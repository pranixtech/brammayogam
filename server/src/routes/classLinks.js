import crypto from 'node:crypto'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { cleanMeetingUrl } from '../meetingUrl.js'
import { classMessagingReady, recipientFor, recordStatuses, validMetaSignature } from '../classLinkWhatsApp.js'

function invalid(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

function schedule({ date, time, link }) {
  if (typeof date !== 'string' || typeof time !== 'string' || typeof link !== 'string') invalid('Enter the class date, time and joining link.')
  const parsed = new Date(`${date}T00:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date
    || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) invalid('Enter a valid class date and time in IST.')
  const url = cleanMeetingUrl(link)
  if (!url || url.length > 1024) invalid('Use a valid Zoom or Google Meet link.')
  if (Date.parse(`${date}T${time}:00+05:30`) + 86400000 <= Date.now()) invalid('Choose a class start time less than 24 hours in the past or in the future.')
  return { date, time, link: url }
}

async function classSettings(client, classId) {
  const { rows: [course] } = await client.query(`
    SELECT c.title, c.meeting_url, d.class_date, d.class_time, d.meeting_url AS invite_url,
      (SELECT json_build_object('date', class_date, 'time', class_time)
       FROM class_link_messages WHERE class_id = c.id ORDER BY created_at DESC LIMIT 1) AS recent
    FROM upcoming_classes c LEFT JOIN class_link_defaults d ON d.class_id = c.id
    WHERE c.id = $1 AND c.deleted_at IS NULL`, [classId])
  if (!course) invalid('This class is no longer available.', 404)
  return {
    title: course.title,
    hasDefaults: Boolean(course.invite_url),
    defaults: {
      date: course.class_date || course.recent?.date || '',
      time: course.class_time || course.recent?.time || '',
      link: cleanMeetingUrl(course.invite_url || course.meeting_url) || '',
    },
  }
}

async function preview(client, filters, registrationId, details) {
  const { classId, whereClause, values } = filters
  if (!classId || classId === 'general') invalid('Select a class before sending.')
  if (registrationId !== undefined && (typeof registrationId !== 'string' || !/^[1-9]\d{0,17}$/.test(registrationId))) invalid('Choose a valid registration.')
  const deeksha = filters.kind === 'deeksha'
  let settings
  if (deeksha) {
    const { rows: [program] } = await client.query(
      'SELECT title, meeting_url FROM deeksha_programs WHERE id=$1 AND is_published', [classId])
    if (!program) invalid('This program is no longer available.', 404)
    settings = { title: program.title, defaults: { date: '', time: '', link: cleanMeetingUrl(program.meeting_url) || '' } }
  } else settings = await classSettings(client, classId)

  const source = filters.sql || `SELECT id, (SELECT registration_code FROM user_accounts WHERE id=class_registrations.user_id) AS registration_code, full_name, phone, country, attendee_relation, attendee_phone, payment_status,
    (SELECT whatsapp_number FROM user_accounts a WHERE a.id=class_registrations.user_id) AS whatsapp_number
    FROM class_registrations ${whereClause}`
  if (registrationId) values.push(registrationId)
  const { rows } = await client.query(`
    SELECT r.*, m.id AS last_id, m.status AS last_status, m.recipient AS last_phone,
      m.class_date, m.class_time, m.meeting_url
    FROM (${source}) r
    LEFT JOIN LATERAL (SELECT * FROM class_link_messages WHERE ${deeksha
      ? 'deeksha_submission_id=r.id AND deeksha_program_id::text=r.program_id'
      : 'registration_id=r.id'}
      ORDER BY created_at DESC LIMIT 1) m ON true
    ${registrationId ? `WHERE r.id = $${values.length}` : ''} ORDER BY r.id`, values)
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
    return { id: row.id, name: row.full_name, registrationCode: row.registration_code, phone, reason, previous: row.last_status, attempt: row.last_id }
  })
  const snapshot = { kind: filters.kind, classId, ...settings, recipients, details }
  return {
    ...snapshot,
    fingerprint: crypto.createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
    configured: classMessagingReady(),
  }
}

export function registerClassLinkRoutes(router, registrationFilters) {
  // Keep previously sent personal links working until they expire.
  router.get('/class-join/:token', async (req, res) => {
    res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' })
    const unavailable = () => res.status(404).send('This class link is unavailable or expired. Please contact Brahmam Foundation.')
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.params.token)) return unavailable()
    const { rows: [course] } = await pool.query(`
      SELECT CASE WHEN m.use_invite_url THEN m.meeting_url ELSE c.meeting_url END AS meeting_url
      FROM class_link_messages m
      JOIN class_registrations r ON r.id = m.registration_id AND r.class_id = m.class_id
      JOIN upcoming_classes c ON c.id = m.class_id AND c.deleted_at IS NULL
      WHERE m.join_token = $1 AND r.payment_status IN ('APPROVED', 'VERIFIED')
        AND ((m.class_date::date + m.class_time::time) AT TIME ZONE 'Asia/Kolkata') + INTERVAL '24 hours' > NOW()`,
    [req.params.token])
    const link = cleanMeetingUrl(course?.meeting_url)
    if (!link) return unavailable()
    return res.redirect(302, link)
  })

  const path = '/admin/registrations/class-links'
  const settingsPath = path + '/defaults/:classId'
  router.get(settingsPath, authenticateAdmin, async (req, res) => {
    const { classId } = registrationFilters(req.params)
    if (classId === 'general') invalid('Select a class.')
    res.set('Cache-Control', 'no-store').json(await classSettings(pool, classId))
  })

  router.put(settingsPath, authenticateAdmin, async (req, res) => {
    const { classId } = registrationFilters(req.params)
    if (classId === 'general') invalid('Select a class.')
    const defaults = schedule(req.body || {})
    const result = await pool.query(`
      INSERT INTO class_link_defaults (class_id, class_date, class_time, meeting_url)
      SELECT id, $2, $3, $4 FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL
      ON CONFLICT (class_id) DO UPDATE SET class_date = EXCLUDED.class_date,
        class_time = EXCLUDED.class_time, meeting_url = EXCLUDED.meeting_url
      RETURNING class_id`, [classId, defaults.date, defaults.time, defaults.link])
    if (!result.rows.length) invalid('This class is no longer available.', 404)
    res.set('Cache-Control', 'no-store').json({ defaults, hasDefaults: true })
  })

  registerInviteRoutes(router, path, registrationFilters, authenticateAdmin)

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

// Staff mounts this after its session middleware and supplies its own restricted filters.
export function registerInviteRoutes(router, path, registrationFilters, auth = []) {
  router.post(path + '/preview', auth, async (req, res) => {
    const { filters, registrationId, details } = req.body || {}
    const result = await preview(pool, registrationFilters(filters || {}), registrationId, details && schedule(details))
    res.set('Cache-Control', 'no-store').json(result)
  })

  router.post(path, auth, async (req, res) => {
    const { filters, registrationId, details, fingerprint } = req.body || {}
    if (!classMessagingReady()) invalid('WhatsApp Cloud API is not configured.', 503)
    const scope = registrationFilters(filters || {})
    if (!scope.classId || scope.classId === 'general') invalid('Select a class before sending.')
    const checked = schedule(details || {})
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const deeksha = scope.kind === 'deeksha'
      await client.query(deeksha
        ? 'SELECT id FROM deeksha_programs WHERE id=$1 AND is_published FOR UPDATE'
        : 'SELECT id FROM upcoming_classes WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [scope.classId])
      const result = await preview(client, scope, registrationId, checked)
      if (fingerprint !== result.fingerprint) invalid('Recipients or message details changed. Preview again.', 409)
      const ready = result.recipients.filter(person => !person.reason)
      if (!ready.length) invalid('No eligible registrations to send.', 409)
      const batchId = crypto.randomUUID()
      await client.query(`INSERT INTO class_link_messages
        (batch_id, ${deeksha ? 'deeksha_submission_id, deeksha_program_id' : 'registration_id, class_id'}, recipient, attendee, title, class_date, class_time, meeting_url, requested_by)
        SELECT $1, id, $2, phone, name, $3, $4, $5, $6, $7
        FROM jsonb_to_recordset($8::jsonb) AS selected(id bigint, phone text, name text)`,
      [batchId, scope.classId, result.title, checked.date, checked.time, checked.link, req.staff ? `Staff #${req.staff.id}` : req.admin.username, JSON.stringify(ready)])
      await client.query('COMMIT')
      res.status(202).json({ batchId, count: ready.length })
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  })
  router.get(path + '/:batchId', auth, async (req, res) => {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(req.params.batchId)) invalid('Invalid send reference.')
    const { rows } = await pool.query(`SELECT COALESCE(registration_id,deeksha_submission_id) AS id, status, error, recipient,
      updated_at AS "updatedAt", class_date AS date, class_time AS time
      FROM class_link_messages WHERE batch_id = $1 AND ($2::text IS NULL OR requested_by=$2) ORDER BY 1`,
    [req.params.batchId, req.staff ? `Staff #${req.staff.id}` : null])
    res.set('Cache-Control', 'no-store').json({ messages: rows })
  })
}
