import { config } from './config.js'

function singleLine(value) {
  return String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
}

export function appointmentWhatsAppPayload(details, settings = config) {
  const common = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: settings.whatsappAppointmentRecipient,
  }

  return {
    ...common,
    type: 'template',
    template: {
      name: settings.whatsappAppointmentTemplateName,
      language: { code: settings.whatsappAppointmentTemplateLanguage },
      components: [{
        type: 'body',
        parameters: [details.name, details.phone, details.purpose, details.description]
          .map((value) => ({ type: 'text', text: singleLine(value) })),
      }],
    },
  }
}

export async function sendAppointmentWhatsApp(details, { settings = config, fetchImpl = fetch } = {}) {
  if (!settings.whatsappCloudAccessToken || !/^\d{5,30}$/.test(settings.whatsappCloudPhoneNumberId)
    || !/^\d{8,15}$/.test(settings.whatsappAppointmentRecipient)
    || !settings.whatsappAppointmentTemplateName) {
    throw Object.assign(new Error('Appointment messaging is not configured.'), { statusCode: 503, code: 'META_NOT_CONFIGURED' })
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetchImpl(
      `https://graph.facebook.com/${encodeURIComponent(settings.whatsappCloudApiVersion)}/${encodeURIComponent(settings.whatsappCloudPhoneNumberId)}/messages`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${settings.whatsappCloudAccessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(appointmentWhatsAppPayload(details, settings)),
        signal: controller.signal,
      },
    )
    const payload = await response.json().catch(() => ({}))
    const messageId = payload?.messages?.[0]?.id
    if (!response.ok || !messageId) {
      const code = payload?.error?.code === 132001 ? 'META_TEMPLATE_UNAVAILABLE' : 'META_SEND_FAILED'
      const error = new Error(payload?.error?.message || 'Meta did not accept the appointment message.')
      throw Object.assign(error, { statusCode: 502, code })
    }
    return messageId
  } catch (error) {
    if (error.statusCode) throw error
    const timedOut = error.name === 'AbortError' || error.name === 'TimeoutError'
    throw Object.assign(new Error(timedOut ? 'Appointment message timed out.' : 'Appointment messaging is unavailable.', { cause: error }), {
      statusCode: timedOut ? 504 : 502,
      code: timedOut ? 'META_TIMEOUT' : 'META_SEND_FAILED',
    })
  } finally {
    clearTimeout(timeout)
  }
}
