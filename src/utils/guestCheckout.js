import { parsePhoneNumberFromString } from 'libphonenumber-js/min'

export function guestDetails(form, invalidNumber) {
  const phone = parsePhoneNumberFromString(form.phone, { defaultCountry: form.country, extract: false })
  if (!phone?.isValid() || phone.ext) throw new Error(invalidNumber)
  return { guest: true, phone: phone.number, city: form.city.trim(), country: form.country, consent: form.consent }
}

export function sameGuest(attempt, details) {
  return attempt.order.prefill?.contact === details.phone && attempt.city === details.city && attempt.country === details.country
}

export function guestPaymentReference({ pendingRegistrationId, pendingDeekshaId, orderId }) {
  const reference = pendingRegistrationId ? { pendingRegistrationId } : { pendingDeekshaId }
  return { order: { ...reference, orderId } }
}
