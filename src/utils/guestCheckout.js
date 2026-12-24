import { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from 'libphonenumber-js/min'

export function guestDialCountry(form) {
  return form.dialCountry || (isSupportedCountry(form.country) ? form.country : 'IN')
}

function parseGuestPhone(phone, country) {
  return parsePhoneNumberFromString(phone.trim().replace(/^00/, '+'), { defaultCountry: country, extract: false })
}

// An international number may have a different prefix from the guest's residence.
export function guestPhoneFields(form, phone) {
  if (!/^\s*(?:\+|00)/.test(phone)) return { phone }
  const current = guestDialCountry(form)
  const parsed = parseGuestPhone(phone, current)
  if (!parsed?.country || parsed.ext || !parsed.isValid()) return { phone }
  const dialCountry = getCountryCallingCode(current) === parsed.countryCallingCode ? current : parsed.country
  return { phone: parsed.nationalNumber, dialCountry }
}

export function guestDetails(form, invalidNumber) {
  const phone = parseGuestPhone(form.phone, guestDialCountry(form))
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
