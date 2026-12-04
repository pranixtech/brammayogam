import { config } from './config.js'
import { pool } from './db.js'

function normalizedRecipient(value) {
  const digits = String(value ?? '').replace(/\D/g, '')
  return /^\d{8,15}$/.test(digits) ? digits : null
}

function templateText(value, fallback = '—') {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return (text || fallback).slice(0, 1024)
}

function formatDate(value) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'To be announced'
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function formatAmount(value) {
  const amount = Number(value)
  return Number.isFinite(amount)
    ? amount.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })
    : '—'
}

function fallbackRegistrationCode(registrationId) {
  return `BY${String(registrationId).padStart(4, '0')}`
}

async function permanentCustomerRegistrationCode(registration) {
  if (!registration.user_id) return fallbackRegistrationCode(registration.id)
  const { rows } = await pool.query(
    'SELECT registration_code FROM user_accounts WHERE id = $1',
    [registration.user_id],
  )
  return rows[0]?.registration_code || fallbackRegistrationCode(registration.id)
}

export function paymentWhatsAppIsConfigured() {
  return Boolean(
    config.whatsappCloudAccessToken
    && /^\d{5,30}$/.test(config.whatsappCloudPhoneNumberId)
    && config.whatsappPaymentTemplateName,
  )
}

async function sendTemplateMessage(registration) {
  const recipient = normalizedRecipient(registration.phone)
  if (!recipient) throw new Error('Registration WhatsApp number is invalid.')

  const customerName = templateText(registration.full_name, 'Customer').replace(/^dear\s+/i, '')
  const registrationCode = await permanentCustomerRegistrationCode(registration)

  const bodyValues = [
    `Dear ${customerName}`,
    registration.class_title,
    registrationCode,
    'To be announced',
    'To be announced',
    formatAmount(registration.fee_amount),
    formatDate(registration.payment_verified_at || registration.created_at),
    registration.razorpay_payment_id,
    'Razorpay',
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
            name: config.whatsappPaymentTemplateName,
            language: { code: config.whatsappPaymentTemplateLanguage },
            components: [{ type: 'body', parameters: bodyValues }],
          },
        }),
        signal: controller.signal,
      },
    )
    const payload = await response.json().catch(() => ({}))
    const messageId = payload?.messages?.[0]?.id
    if (!response.ok || !messageId) {
      throw new Error(payload?.error?.message || 'WhatsApp payment confirmation could not be sent.')
    }
    return messageId
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('WhatsApp payment confirmation timed out.', { cause: error })
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

export async function dispatchPaymentWhatsAppConfirmation(registrationId) {
  if (!paymentWhatsAppIsConfigured()) return { sent: false, reason: 'NOT_CONFIGURED' }

  const claimed = await pool.query(
    `UPDATE class_registrations
        SET whatsapp_confirmation_status = 'SENDING',
            whatsapp_confirmation_attempts = whatsapp_confirmation_attempts + 1,
            whatsapp_confirmation_attempted_at = NOW(),
            whatsapp_confirmation_error = ''
      WHERE id = $1
        AND payment_method = 'RAZORPAY'
        AND payment_status = 'VERIFIED'
        AND (
          whatsapp_confirmation_status IN ('PENDING', 'FAILED')
          OR (
            whatsapp_confirmation_status = 'SENDING'
            AND whatsapp_confirmation_attempted_at < NOW() - INTERVAL '15 minutes'
          )
        )
        AND whatsapp_confirmation_attempts < 5
      RETURNING *`,
    [registrationId],
  )
  const registration = claimed.rows[0]
  if (!registration) return { sent: false, reason: 'ALREADY_HANDLED' }

  try {
    const messageId = await sendTemplateMessage(registration)
    await pool.query(
      `UPDATE class_registrations
          SET whatsapp_confirmation_status = 'SENT',
              whatsapp_confirmation_message_id = $1,
              whatsapp_confirmation_sent_at = NOW(),
              whatsapp_confirmation_error = ''
        WHERE id = $2 AND whatsapp_confirmation_status = 'SENDING'`,
      [messageId, registration.id],
    )
    return { sent: true, messageId }
  } catch (error) {
    await pool.query(
      `UPDATE class_registrations
          SET whatsapp_confirmation_status = 'FAILED',
              whatsapp_confirmation_error = $1
        WHERE id = $2 AND whatsapp_confirmation_status = 'SENDING'`,
      [templateText(error.message, 'Unknown WhatsApp delivery error').slice(0, 500), registration.id],
    )
    throw error
  }
}

export async function retryPendingPaymentWhatsAppConfirmations() {
  if (!paymentWhatsAppIsConfigured()) return
  const { rows } = await pool.query(
    `SELECT id FROM class_registrations
      WHERE payment_method = 'RAZORPAY'
        AND payment_status = 'VERIFIED'
        AND (
          whatsapp_confirmation_status IN ('PENDING', 'FAILED')
          OR (
            whatsapp_confirmation_status = 'SENDING'
            AND whatsapp_confirmation_attempted_at < NOW() - INTERVAL '15 minutes'
          )
        )
        AND whatsapp_confirmation_attempts < 5
      ORDER BY created_at ASC
      LIMIT 25`,
  )
  for (const row of rows) {
    await dispatchPaymentWhatsAppConfirmation(row.id).catch((error) => {
      console.error(`Payment WhatsApp confirmation failed for registration ${row.id}:`, error.message)
    })
  }
}
