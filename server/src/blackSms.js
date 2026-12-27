import { config } from './config.js'

const isProduction = process.env.NODE_ENV === 'production'

export function isBlackSmsSmsConfigured() {
  return Boolean(config.blackSmsApiKey && config.blackSmsSenderId)
    && Number.isInteger(config.blackSmsSmsRoute)
    && config.blackSmsSmsRoute >= 1
    && config.blackSmsSmsRoute <= 9
}

export function blackSmsRecipient(phone) {
  return phone.startsWith('91') && phone.length === 12 ? phone.slice(2) : null
}

export async function sendOtpByBlackSms(phone, otp) {
  if (!isBlackSmsSmsConfigured()) {
    if (!isProduction) return { delivered: false }
    throw Object.assign(new Error('SMS OTP delivery is not configured. Contact the site administrator.'), { statusCode: 503 })
  }

  const recipient = blackSmsRecipient(phone)
  if (!recipient) {
    throw Object.assign(new Error('SMS verification is currently available for Indian mobile numbers only.'), { statusCode: 400 })
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch('https://blacksms.in/sms', {
      method: 'POST',
      headers: {
        Authorization: config.blackSmsApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender_id: config.blackSmsSenderId,
        variables_values: otp,
        numbers: recipient,
        route: config.blackSmsSmsRoute,
      }),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok || Number(payload.status) !== 1) {
      throw Object.assign(new Error(payload.message || 'SMS OTP could not be sent. Please try again.'), { statusCode: 502 })
    }
    return { delivered: true, provider: 'BLACKSMS' }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('SMS OTP delivery timed out. Please try again.'), { statusCode: 504 })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}
