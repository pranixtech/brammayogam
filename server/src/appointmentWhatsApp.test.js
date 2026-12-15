import assert from 'node:assert/strict'
import test from 'node:test'
import { appointmentFields } from './routes/appointments.js'
import { appointmentWhatsAppPayload, sendAppointmentWhatsApp } from './appointmentWhatsApp.js'

const details = {
  name: 'Anu',
  phone: '+91 98765 43210',
  purpose: 'Meditation guidance',
  description: 'Please arrange a short call.',
}

const settings = {
  whatsappCloudAccessToken: 'test-token',
  whatsappCloudPhoneNumberId: '1234567890',
  whatsappCloudApiVersion: 'v27.0',
  whatsappAppointmentRecipient: '919944026348',
  whatsappAppointmentTemplateName: 'brahmam_appointment_request',
  whatsappAppointmentTemplateLanguage: 'en',
}

test('validates all appointment fields and the phone number', () => {
  assert.deepEqual(appointmentFields(details), details)
  assert.equal(appointmentFields({ ...details, name: '   ' }), null)
  assert.equal(appointmentFields({ ...details, phone: 'not a phone' }), null)
  assert.equal(appointmentFields({ ...details, description: 'x'.repeat(601) }), null)
})

test('builds a template payload addressed to the configured recipient', () => {
  const payload = appointmentWhatsAppPayload({ ...details, description: 'Line one\nLine two' }, settings)
  assert.equal(payload.to, '919944026348')
  assert.equal(payload.type, 'template')
  assert.equal(payload.template.components[0].parameters[3].text, 'Line one Line two')
})

test('uses four parameters when an approved template is configured', () => {
  const payload = appointmentWhatsAppPayload(details, { ...settings, whatsappAppointmentTemplateName: 'appointment_request' })
  assert.equal(payload.type, 'template')
  assert.equal(payload.template.name, 'appointment_request')
  assert.deepEqual(payload.template.components[0].parameters.map(({ text }) => text), Object.values(details))
})

test('returns the Meta message ID only after Meta accepts the request', async () => {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ url, options })
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.test' }] }) }
  }
  const messageId = await sendAppointmentWhatsApp(details, { settings, fetchImpl })
  assert.equal(messageId, 'wamid.test')
  assert.equal(calls.length, 1)
  assert.match(calls[0].url, /\/1234567890\/messages$/)
  assert.equal(JSON.parse(calls[0].options.body).to, '919944026348')
})

test('reports when the Meta template is unavailable', async () => {
  const fetchImpl = async () => ({
    ok: false,
    json: async () => ({ error: { code: 132001, message: 'Template not found' } }),
  })
  await assert.rejects(
    sendAppointmentWhatsApp(details, { settings, fetchImpl }),
    (error) => error.statusCode === 502 && error.code === 'META_TEMPLATE_UNAVAILABLE',
  )
})
