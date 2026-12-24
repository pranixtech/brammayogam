import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guestDetails, guestPaymentReference, sameGuest } from '../src/utils/guestCheckout.js'

test('guest forms send only the current contact details and consent', () => {
  const form = { city: ' London ', country: 'GB', phone: '07911 123456', consent: true, fullName: 'Old', email: 'old@example.org' }
  assert.deepEqual(guestDetails(form), {
    guest: true, city: 'London', country: 'GB', phone: '+447911123456', consent: true,
  })
  assert.equal(guestDetails({ ...form, phone: '+91 98765 43210' }).phone, '+919876543210')
  assert.equal(guestDetails({ ...form, phone: '9876543210', country: 'IN' }).phone, '+919876543210')
  for (const phone of ['123', 'call +447911123456', '+447911123456 ext. 42']) {
    assert.throws(() => guestDetails({ ...form, phone }, 'Invalid number'), /Invalid number/)
  }
})

test('guest recovery omits prefill and a retry must match the original guest', () => {
  const details = { phone: '+919876543210', city: 'Chennai', country: 'IN' }
  for (const id of ['pendingRegistrationId', 'pendingDeekshaId']) {
    const order = { orderId: 'order_1', [id]: 'pending', prefill: { contact: details.phone } }
    const attempt = { order, city: details.city, country: details.country }
    assert.ok(sameGuest(attempt, details))
    for (const edit of [{ phone: '+447911123456' }, { country: 'US' }, { city: 'Mumbai' }]) {
      assert.equal(sameGuest(attempt, { ...details, ...edit }), false)
    }
    const stored = guestPaymentReference(order)
    assert.deepEqual(stored, { order: { orderId: 'order_1', [id]: 'pending' } })
    assert.equal(sameGuest(stored, details), false)
  }
})
