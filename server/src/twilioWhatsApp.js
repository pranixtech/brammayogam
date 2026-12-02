import { config } from './config.js'

function normalizedSender(value) {
  const sender = String(value ?? '').trim().replace(/^whatsapp:/i, '')
  return /^\+[1-9]\d{7,14}$/.test(sender) ? sender : null
}

export function twilioWhatsAppIsConfigured() {
  return /^AC[a-f0-9]{32}$/i.test(config.twilioAccountSid)
    && Boolean(config.twilioAuthToken)
    && Boolean(normalizedSender(config.twilioWhatsAppFrom))
    && /^HX[a-f0-9]{32}$/i.test(config.twilioWhatsAppContentSid)
    && /^[1-9]\d{0,2}$/.test(config.twilioWhatsAppOtpVariable)
}

export function twilioWhatsAppHasConfiguration() {
  return Boolean(
    config.twilioAccountSid
    || config.twilioAuthToken
    || config.twilioWhatsAppFrom
    || config.twilioWhatsAppContentSid,
  )
}

export async function sendTwilioWhatsAppOtp(phone, otp) {
  if (!twilioWhatsAppIsConfigured()) {
    throw Object.assign(new Error('Twilio WhatsApp OTP is not configured.'), { statusCode: 503 })
  }
  if (!/^\d{8,15}$/.test(String(phone)) || !/^\d{6}$/.test(String(otp))) {
    throw Object.assign(new Error('WhatsApp OTP recipient details are invalid.'), { statusCode: 400 })
  }

  const parameters = new URLSearchParams({
    To: `whatsapp:+${phone}`,
    From: `whatsapp:${normalizedSender(config.twilioWhatsAppFrom)}`,
    ContentSid: config.twilioWhatsAppContentSid,
    ContentVariables: JSON.stringify({ [config.twilioWhatsAppOtpVariable]: otp }),
  })
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)

  try {
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(config.twilioAccountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.twilioAccountSid}:${config.twilioAuthToken}`).toString('base64')}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: parameters,
        signal: controller.signal,
      },
    )
    const payload = await response.json().catch(() => ({}))
    if (!response.ok || !payload.sid) {
      const providerCode = Number.isInteger(payload.code) ? ` (${payload.code})` : ''
      throw Object.assign(new Error(`WhatsApp OTP could not be sent through Twilio${providerCode}. Please try again.`), { statusCode: 502 })
    }
    return { delivered: true, provider: 'TWILIO' }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('Twilio WhatsApp OTP delivery timed out. Please try again.'), { statusCode: 504 })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
