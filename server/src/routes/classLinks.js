import crypto from 'node:crypto'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { cleanMeetingUrl } from '../meetingUrl.js'
import { classMessagingReady, recipientFor, recordStatuses, validMetaSignature } from '../classLinkWhatsApp.js'

function invalid(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

function schedule({ date, time, link, showJoinButton = false }) {
  if (typeof showJoinButton !== 'boolean') invalid('Choose whether to include a Join button.')
  if (typeof date !== 'string' || typeof time !== 'string' || typeof link !== 'string') invalid('Enter the class date, time and joining link.')
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
    || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid('Enter a valid class date and time in IST.')
  const url = cleanMeetingUrl(link)
  if (!url || url.length > 1024 || new URL(url).username || new URL(url).password) invalid('Use a valid Zoom or Google Meet link.')
  if (showJoinButton && Date.parse(`${date}T${time}:00+05:30`) + 86400000 <= Date.now()) invalid('The Join button would already be expired.')
  return { date, time, link: url, showJoinButton }
}

async function preview(client, filters, registrationId, details) {
  const { classId, whereClause, values } = filters
  if (!classId || classId === 'general') invalid('Select a class before sending.')
  if (registrationId !== undefined && (typeof registrationId !== 'string' || !/^[1-9]\d{0,17}$/.test(registrationId))) invalid('Choose a valid registration.')
  const { rows: [course] } = await client.query(`SELECT title, meeting_url,
    (SELECT json_build_object('date', class_date, 'time', class_time, 'link', meeting_url)
      FROM class_link_messages WHERE class_id = $1 ORDER BY created_at DESC LIMIT 1) AS recent
    FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL`, [classId])
  if (!course) invalid('This class is no longer available.', 404)
  if (details?.showJoinButton && details.link !== cleanMeetingUrl(course.meeting_url)) {
    invalid('The class link changed. Reopen this dialog to review the link from Upcoming Classes.', 409)
  }
  if (registrationId) values.push(registrationId)
  const { rows } = await client.query(`
    SELECT r.*, a.whatsapp_number, m.id AS last_id, m.status AS last_status, m.recipient AS last_phone,
      m.class_date, m.class_time, m.meeting_url
    FROM (SELECT id, user_id, full_name, phone, country, attendee_relation, attendee_phone, payment_status
      FROM class_registrations ${whereClause} ${registrationId ? `AND id = $${values.length}` : ''}) r
    LEFT JOIN user_accounts a ON a.id = r.user_id
    LEFT JOIN LATERAL (SELECT * FROM class_link_messages WHERE registration_id = r.id
      ORDER BY created_at DESC LIMIT 1) m ON true ORDER BY r.id`, values)
  if (!rows.length) invalid('No matching registrations. Refresh the list.', 409)
  const recipients = rows.map(row => {
    const phone = recipientFor(row)
    let reason = ''
    if (!['APPROVED', 'VERIFIED'].includes(row.payment_status)) reason = 'Awaiting approval'
    else if (!phone) reason = 'Invalid WhatsApp number'
    else if (['QUEUED', 'SENDING'].includes(row.last_status)) reason = 'In progress'
    else if (!registrationId && row.last_phone === phone && row.last_status !== 'FAILED') {
      if (row.last_status === 'UNKNOWN') reason = 'Check previous attempt'
      else if (details && row.class_date === details.date && row.class_time === details.time && row.meeting_url === details.link) reason = 'Already submitted'
    }
    return { id: row.id, name: row.full_name, phone, reason, previous: row.last_status, attempt: row.last_id }
  })
  const snapshot = { classId, title: course.title, recipients, details }
  return {
    ...snapshot,
    savedLink: course.meeting_url,
    defaults: { showJoinButton: Boolean(course.meeting_url), date: course.recent?.date || '', time: course.recent?.time || '', link: course.meeting_url || course.recent?.link || '' },
    fingerprint: crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    configured: classMessagingReady(),
  }
}

export function registerClassLinkRoutes(router, registrationFilters) {
  router.get('/class-join/:token', async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' })
    const unavailable = () => res.status(404).send('This class link is unavailable or expired. Please contact Brahmam Foundation.')
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.params.token)) return unavailable()
    const { rows: [course] } = await pool.query(`
      SELECT c.meeting_url FROM class_link_messages m
      JOIN class_registrations r ON r.id = m.registration_id AND r.class_id = m.class_id
      JOIN upcoming_classes c ON c.id = m.class_id
      WHERE m.join_token = $1 AND r.payment_status IN ('APPROVED', 'VERIFIED')
        AND ((m.class_date::date + m.class_time::time) AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours' > NOW()`,
    [req.params.token])
    const link = cleanMeetingUrl(course?.meeting_url)
    if (!link || new URL(link).username || new URL(link).password) return unavailable()
    return res.redirect(302, link)
  })

  const path = '/admin/registrations/class-links'
  router.post(path + '/preview', authenticateAdmin, async (req, res) => {
    const { filters, registrationId, details } = req.body || {}
    const result = await preview(pool, registrationFilters(filters || {}), registrationId, details && schedule(details))
    res.set('Cache-Control', 'no-store').json(result)
  })

  router.post(path, authenticateAdmin, async (req, res) => {
    const { filters, registrationId, details, fingerprint } = req.body || {}
    if (!classMessagingReady()) invalid('WhatsApp Cloud API is not configured.', 503)
    const scope = registrationFilters(filters || {})
    if (!scope.classId || scope.classId === 'general') invalid('Select a class before sending.')
    const checked = schedule(details || {})
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT id FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL FOR UPDATE', [scope.classId])
      const result = await preview(client, scope, registrationId, checked)
      if (fingerprint !== result.fingerprint) invalid('Recipients or message details changed. Preview again.', 409)
      const ready = result.recipients.filter(person => !person.reason)
      if (!ready.length) invalid('No eligible registrations to send.', 409)
      const batchId = crypto.randomUUID()
      await client.query(`INSERT INTO class_link_messages
        (batch_id, registration_id, class_id, recipient, attendee, title, class_date, class_time, meeting_url, requested_by, join_token)
        SELECT $1, id, $2, phone, name, $3, $4, $5, $6, $7, CASE WHEN $9 THEN gen_random_uuid() END
        FROM jsonb_to_recordset($8::jsonb) AS selected(id bigint, phone text, name text)`,
      [batchId, scope.classId, result.title, checked.date, checked.time, checked.link, req.admin.username, JSON.stringify(ready), checked.showJoinButton])
      await client.query('COMMIT')
      res.status(202).json({ batchId, count: ready.length })
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })
  router.get(path + '/:batchId', authenticateAdmin, async (req, res) => {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(req.params.batchId)) invalid('Invalid send reference.')
    const { rows } = await pool.query(`SELECT registration_id AS id, status, error, recipient,
      updated_at AS "updatedAt", class_date AS date, class_time AS time
      FROM class_link_messages WHERE batch_id = $1 ORDER BY registration_id`, [req.params.batchId])
    res.set('Cache-Control', 'no-store').json({ messages: rows })
  })

  router.get('/whatsapp/webhook', (req, res) => {
    if (!config.whatsappWebhookVerifyToken || req.query['hub.mode'] !== 'subscribe'
      || req.query['hub.verify_token'] !== config.whatsappWebhookVerifyToken) return res.sendStatus(403)
    res.type('text/plain').send(String(req.query['hub.challenge'] || ''))
  })
  router.post('/whatsapp/webhook', async (req, res) => {
    if (!validMetaSignature(req.rawBody, req.get('x-hub-signature-256'), config.whatsappAppSecret)) return res.sendStatus(403)
    await recordStatuses(req.body)
    res.sendStatus(200)
  })
}
