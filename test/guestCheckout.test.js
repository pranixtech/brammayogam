import assert from 'node:assert/strict'
import { test } from 'node:test'
import { guestDetails, guestDialCountry, guestPaymentReference, guestPhoneFields, sameGuest } from '../src/utils/guestCheckout.js'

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

test('the guest calling code follows residence until chosen separately and resets on a new form', () => {
  const blank = { country: '', phone: '' }
  assert.equal(guestDialCountry(blank), 'IN')
  assert.equal(guestDialCountry({ ...blank, country: 'MY' }), 'MY')
  assert.equal(guestDialCountry({ ...blank, country: 'AQ' }), 'IN')
  const form = { city: 'Chennai', country: 'IN', dialCountry: 'MY', phone: '012 343 78906', consent: true }
  assert.deepEqual(guestDetails(form), {
    guest: true, city: 'Chennai', country: 'IN', phone: '+601234378906', consent: true,
  })
  assert.equal(guestDialCountry({ ...form, country: 'US' }), 'MY')
  assert.equal(guestDialCountry(blank), 'IN')
})

test('pasting an international number selects its prefix once and preserves significant zeros', () => {
  const form = { city: 'Chennai', country: 'IN', dialCountry: 'US' }
  for (const [phone, dialCountry, local, international] of [
    ['+91 98765 43210', 'IN', '9876543210', '+919876543210'],
    ['0044 (0) 20 7946 0000', 'GB', '2079460000', '+442079460000'],
    ['+39 02 3661 8300', 'IT', '0236618300', '+390236618300'],
    ['+1 (202) 555-0149', 'US', '2025550149', '+12025550149'],
  ]) {
    const fields = guestPhoneFields(form, phone)
    assert.deepEqual(fields, { dialCountry, phone: local })
    assert.equal(guestDetails({ ...form, ...fields }).phone, international)
    assert.equal(guestDetails({ ...form, phone }).phone, international)
  }
  for (const phone of ['+44', '+91 98765 43210 ext 4', 'invalid']) {
    assert.deepEqual(guestPhoneFields(form, phone), { phone })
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
