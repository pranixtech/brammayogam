import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { classLinkPayload, recipientFor, submitClassLink, validMetaSignature } from './classLinkWhatsApp.js'
import { cleanMeetingUrl } from './meetingUrl.js'

test('meeting links preserve Zoom passcodes and reject embedded account credentials', () => {
  const link = 'https://us02web.zoom.us/j/12345678?pwd=sample'
  assert.equal(cleanMeetingUrl(link), link)
  assert.equal(cleanMeetingUrl('https://meet.google.com/abc-defg-hij'), 'https://meet.google.com/abc-defg-hij')
  assert.equal(cleanMeetingUrl('https://name:secret@zoom.us/j/12345678'), null)
  assert.equal(cleanMeetingUrl('https://name@meet.google.com/abc-defg-hij'), null)
})

const message = {
  id: 'b13d6184-2954-464c-9ebf-779668e6f604',
  recipient: '14155550123',
  attendee: 'Meena  Kumar',
  title: 'Online Meditation',
  class_date: '2027-04-02',
  class_time: '19:05',
  meeting_url: 'https://zoom.us/j/123?pwd=abc',
}

test('class invites use the English Join template with only five body parameters and no button', () => {
  const payload = classLinkPayload(message)
  assert.equal(payload.template.name, 'brahmam_class_join')
  assert.equal(payload.template.language.code, 'en')
  assert.equal(payload.to, message.recipient)
  assert.equal(payload.biz_opaque_callback_data, message.id)
  const link = message.meeting_url
  assert.deepEqual(payload.template.components, [{
    type: 'body',
    parameters: ['Meena Kumar', 'Online Meditation', '02/Apr/2027', '7:05 PM IST', link]
      .map(text => ({ type: 'text', text })),
  }])
})

test('send the previewed Meet or Zoom URL unchanged even if a legacy token exists', async () => {
  for (const url of ['https://meet.google.com/abc-defg-hij', 'https://us02web.zoom.us/j/123?pwd=a%2Bb&from=invite']) {
    const send = async (_, options) => {
      const { template } = JSON.parse(options.body)
      assert.equal(template.components[0].parameters[4].text, url)
      return Response.json({ messages: [{ id: 'wamid.test' }] })
    }
    const result = await submitClassLink({ ...message, meeting_url: url, join_token: 'legacy' }, send)
    assert.equal(result.status, 'ACCEPTED')
  }
})

test('missing or unsafe meeting links never reach Meta', async t => {
  const send = t.mock.fn()
  for (const meeting_url of [null, '', 'https://example.org/j', 'https://user@zoom.us/j']) {
    const result = await submitClassLink({ ...message, meeting_url }, send)
    assert.equal(result.status, 'FAILED')
  }
  assert.equal(send.mock.callCount(), 0)
})

test('use family contact first, then current account WhatsApp, then the registration phone', () => {
  const family = { attendee_relation: 'FATHER', attendee_phone: '98765 43210', country: 'IN', whatsapp_number: '14155550123', phone: '+44 7700 900123' }
  assert.equal(recipientFor(family), '919876543210')
  assert.equal(recipientFor({ ...family, attendee_phone: '' }), '14155550123')
  assert.equal(recipientFor({ ...family, attendee_relation: 'SELF', whatsapp_number: '' }), '447700900123')
  assert.equal(recipientFor({ ...family, attendee_phone: '1234' }), '')
})

test('distinguish Meta acceptance, rejection and uncertain sends', async () => {
  const accepted = await submitClassLink(message, async () => Response.json({ messages: [{ id: 'wamid.test' }] }))
  assert.deepEqual(accepted, { status: 'ACCEPTED', id: 'wamid.test' })
  const rejected = await submitClassLink(message, async () => Response.json({ error: { message: 'Invalid recipient' } }, { status: 400 }))
  assert.deepEqual(rejected, { status: 'FAILED', error: 'Invalid recipient' })
  const missing = await submitClassLink(message, async () => Response.json({}))
  assert.equal(missing.status, 'UNKNOWN')
  const timedOut = await submitClassLink(message, async () => { throw new Error('Timeout') })
  assert.equal(timedOut.status, 'UNKNOWN')
})

test('only accept signed status updates for the exact webhook body', () => {
  const raw = Buffer.from('{"entry":[]}')
  const signature = 'sha256=' + createHmac('sha256', 'test-key').update(raw).digest('hex')
  assert.equal(validMetaSignature(raw, signature, 'test-key'), true)
  assert.equal(validMetaSignature(Buffer.from('{}'), signature, 'test-key'), false)
  assert.equal(validMetaSignature(raw, signature, ''), false)
  assert.equal(validMetaSignature(raw, undefined, 'test-key'), false)
})
