import { formatIndiaDate } from './indiaDate.js'
import { cleanMeetingUrl } from './meetingUrl.js'
import crypto from 'node:crypto'
import { config } from './config.js'
import { pool } from './db.js'

export function classMessagingReady() {
  return Boolean(config.whatsappCloudAccessToken && /^\d{5,30}$/.test(config.whatsappCloudPhoneNumberId))
}

export function recipientFor(row) {
  const number = (row.attendee_relation !== 'SELF' && row.attendee_phone) || row.whatsapp_number || row.phone
  let digits = String(number || '').replace(/\D/g, '')
  if (!/^[+\d][\d\s()-]*$/.test(number || '')) return ''
  if (row.country === 'IN' && !String(number).startsWith('+') && /^0?[6-9]\d{9}$/.test(digits)) {
    digits = '91' + digits.slice(-10)
  }
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : ''
}

export function classLinkPayload(message) {
  const [hour, minute] = message.class_time.split(':')
  const time = `${Number(hour) % 12 || 12}:${minute} ${Number(hour) >= 12 ? 'PM' : 'AM'} IST`
  const link = cleanMeetingUrl(message.meeting_url)
  if (!link || link.length > 1024) throw new Error('Invalid meeting URL.')
  const fields = [message.attendee, message.title, formatIndiaDate(message.class_date), time, link]
  const components = [
    { type: 'body', parameters: fields.map(value => ({ type: 'text', text: value.replace(/\s+/g, ' ').trim() })) },
  ]
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: message.recipient,
    biz_opaque_callback_data: message.id,
    type: 'template',
    template: {
      name: 'brahmam_class_join',
      language: { code: 'en' },
      components,
    },
  }
}

export async function submitClassLink(message, fetchImpl = fetch) {
  let invitation
  try {
    invitation = classLinkPayload(message)
  } catch {
    return { status: 'FAILED', error: 'Invalid invitation details. Check the meeting link and preview again.' }
  }
  try {
    const response = await fetchImpl(
      `https://graph.facebook.com/${encodeURIComponent(config.whatsappCloudApiVersion)}/${config.whatsappCloudPhoneNumberId}/messages`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.whatsappCloudAccessToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(invitation),
        signal: AbortSignal.timeout(15000),
      },
    )
    const payload = await response.json()
    const id = payload.messages?.[0]?.id
    if (response.ok && id) return { status: 'ACCEPTED', id }
    if (payload.error || !response.ok) {
      return { status: 'FAILED', error: String(payload.error?.message || 'Meta rejected the message.').slice(0, 350) }
    }
  } catch {
    // An interrupted request may already have been accepted. Never retry it automatically.
  }
  return { status: 'UNKNOWN', error: 'No confirmation from Meta. Check before resending.' }
}

async function processNext() {
  const { rows: [message] } = await pool.query(`
    UPDATE class_link_messages SET status = 'SENDING', updated_at = NOW()
    WHERE id = (SELECT id FROM class_link_messages WHERE status = 'QUEUED'
      ORDER BY created_at, registration_id LIMIT 1 FOR UPDATE SKIP LOCKED)
    RETURNING *`)
  if (!message) return false
  const { rows: [current] } = message.deeksha_submission_id ? await pool.query(`
    SELECT r.phone, r.country, a.whatsapp_number FROM deeksha_submissions r
    LEFT JOIN user_accounts a ON a.id=r.user_id
    JOIN deeksha_programs d ON d.id=$2 AND d.is_published
    WHERE r.id=$1 AND r.payment_status='VERIFIED'
      AND EXISTS (SELECT 1 FROM jsonb_array_elements(r.selected_programs) p WHERE p->>'id'=d.id::text)`,
  [message.deeksha_submission_id, message.deeksha_program_id]) : await pool.query(`
    SELECT r.*, a.whatsapp_number FROM class_registrations r
    JOIN upcoming_classes c ON c.id=r.class_id AND c.deleted_at IS NULL
    LEFT JOIN user_accounts a ON a.id = r.user_id
    WHERE r.id = $1 AND r.class_id = $2 AND r.payment_status IN ('VERIFIED','APPROVED')`,
  [message.registration_id, message.class_id])
  const result = current && recipientFor(current) === message.recipient
    ? await submitClassLink(message)
    : { status: 'FAILED', error: 'Registration or WhatsApp number changed. Review before sending again.' }
  await pool.query(`UPDATE class_link_messages SET status = $2, message_id = $3, error = $4, updated_at = NOW()
    WHERE id = $1 AND status = 'SENDING'`, [message.id, result.status, result.id || null, result.error || ''])
  return true
}

export function startClassLinkWorker() {
  let active
  let stopped = false
  async function drain() {
    await pool.query(`UPDATE class_link_messages SET status = 'UNKNOWN', updated_at = NOW(),
      error = 'Send interrupted. Check before resending.'
      WHERE status = 'SENDING' AND updated_at < NOW() - INTERVAL '2 minutes'`)
    while (!stopped && classMessagingReady() && await processNext()) {
      await new Promise(resolve => setTimeout(resolve, 250))
    }
  }
  const timer = setInterval(() => {
    if (!active) active = drain().catch(error => console.error('Class message worker:', error.message))
      .finally(() => { active = null })
  }, 2000)
  return async () => {
    clearInterval(timer)
    stopped = true
    await active
  }
}

export function validMetaSignature(rawBody, signature, secret) {
  if (!secret || !rawBody || !/^sha256=[0-9a-f]{64}$/.test(signature || '')) return false
  const digest = crypto.createHmac('sha256', secret).update(rawBody).digest()
  return crypto.timingSafeEqual(digest, Buffer.from(signature.slice(7), 'hex'))
}

const previous = {
  sent: ['SENDING', 'UNKNOWN', 'ACCEPTED'],
  failed: ['SENDING', 'UNKNOWN', 'ACCEPTED', 'SENT'],
  delivered: ['SENDING', 'UNKNOWN', 'ACCEPTED', 'SENT', 'FAILED'],
  read: ['SENDING', 'UNKNOWN', 'ACCEPTED', 'SENT', 'FAILED', 'DELIVERED'],
}

export async function recordStatuses(body) {
  for (const entry of body?.entry || []) {
    for (const { value } of entry.changes || []) {
      if (value?.metadata?.phone_number_id !== config.whatsappCloudPhoneNumberId) continue
      for (const event of value.statuses || []) {
        if (!event.id || !Object.hasOwn(previous, event.status)) continue
        const error = event.status === 'failed' ? event.errors?.[0]?.title || 'WhatsApp delivery failed.' : ''
        await pool.query(`UPDATE class_link_messages
          SET status = $2, updated_at = NOW(), error = $3, message_id = $1
          WHERE (message_id = $1 OR (message_id IS NULL AND id::text = $4))
            AND status = ANY($5::text[])`,
        [event.id, event.status.toUpperCase(), error.slice(0, 350), event.biz_opaque_callback_data || '', previous[event.status]])
      }
    }
  }
}
