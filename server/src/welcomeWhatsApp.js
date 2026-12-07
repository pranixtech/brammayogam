import { config } from './config.js'
import { pool } from './db.js'

function normalizedRecipient(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return /^\d{8,15}$/.test(digits) ? digits : null
}

function templateText(value, fallback = 'Not provided') {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (text || fallback).slice(0, 1024)
}

function displayedPhone(value) {
  const digits = normalizedRecipient(value)
  return digits ? `+${digits}` : 'Not provided'
}

function registrationDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not provided'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function welcomeWhatsAppIsConfigured() {
  return Boolean(
    config.whatsappCloudAccessToken
    && /^\d{5,30}$/.test(config.whatsappCloudPhoneNumberId)
    && config.whatsappWelcomeTemplateName,
  )
}

async function sendWelcomeTemplate(user) {
  const recipient = normalizedRecipient(user.whatsapp_number)
  if (!recipient) throw new Error('Account WhatsApp number is invalid.')

  const bodyValues = [
    user.full_name,
    user.registration_code,
    displayedPhone(user.phone),
    displayedPhone(user.whatsapp_number),
    user.email,
    registrationDate(user.created_at),
  ].map((value) => ({ type: 'text', text: templateText(value) }))

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch(
      `https://graph.facebook.com/${encodeURIComponent(config.whatsappCloudApiVersion)}/${encodeURIComponent(config.whatsappCloudPhoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.whatsappCloudAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'template',
          template: {
            name: config.whatsappWelcomeTemplateName,
            language: { code: config.whatsappWelcomeTemplateLanguage },
            components: [{ type: 'body', parameters: bodyValues }],
          },
        }),
        signal: controller.signal,
      },
    )
    const payload = await response.json().catch(() => ({}))
    const messageId = payload?.messages?.[0]?.id
    if (!response.ok || !messageId) {
      throw new Error(payload?.error?.message || 'Welcome WhatsApp message could not be sent.')
    }
    return messageId
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('Welcome WhatsApp message timed out.', { cause: error })
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export async function dispatchWelcomeWhatsApp(userId) {
  if (!welcomeWhatsAppIsConfigured()) return { sent: false, reason: 'NOT_CONFIGURED' }

  const claimed = await pool.query(
    `UPDATE user_accounts
        SET welcome_whatsapp_status = 'SENDING',
            welcome_whatsapp_attempts = welcome_whatsapp_attempts + 1,
            welcome_whatsapp_attempted_at = NOW(),
            welcome_whatsapp_error = ''
      WHERE id = $1
        AND (
          welcome_whatsapp_status IN ('PENDING', 'FAILED')
          OR (
            welcome_whatsapp_status = 'SENDING'
            AND welcome_whatsapp_attempted_at < NOW() - INTERVAL '15 minutes'
          )
        )
        AND welcome_whatsapp_attempts < 5
      RETURNING id, full_name, phone, whatsapp_number, email, registration_code, created_at`,
    [userId],
  )
  const user = claimed.rows[0]
  if (!user) return { sent: false, reason: 'ALREADY_HANDLED' }

  try {
    const messageId = await sendWelcomeTemplate(user)
    await pool.query(
      `UPDATE user_accounts
          SET welcome_whatsapp_status = 'SENT',
              welcome_whatsapp_message_id = $1,
              welcome_whatsapp_sent_at = NOW(),
              welcome_whatsapp_error = ''
        WHERE id = $2 AND welcome_whatsapp_status = 'SENDING'`,
      [messageId, user.id],
    )
    return { sent: true, messageId }
  } catch (error) {
    await pool.query(
      `UPDATE user_accounts
          SET welcome_whatsapp_status = 'FAILED',
              welcome_whatsapp_error = $1
        WHERE id = $2 AND welcome_whatsapp_status = 'SENDING'`,
      [templateText(error.message, 'Unknown WhatsApp delivery error').slice(0, 500), user.id],
    )
    throw error
  }
}

export async function retryPendingWelcomeWhatsAppMessages() {
  if (!welcomeWhatsAppIsConfigured()) return
  const { rows } = await pool.query(
    `SELECT id FROM user_accounts
      WHERE (
        welcome_whatsapp_status IN ('PENDING', 'FAILED')
        OR (
          welcome_whatsapp_status = 'SENDING'
          AND welcome_whatsapp_attempted_at < NOW() - INTERVAL '15 minutes'
        )
      )
      AND welcome_whatsapp_attempts < 5
      ORDER BY created_at ASC
      LIMIT 25`,
  )
  for (const row of rows) {
    await dispatchWelcomeWhatsApp(row.id).catch((error) => {
      console.error(`Welcome WhatsApp message failed for user ${row.id}:`, error.message)
    })
  }
}
