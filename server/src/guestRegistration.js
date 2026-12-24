import { getCountryOptions } from './data/countries.js'

const countries = new Set(getCountryOptions('en').map(({ code }) => code))

function invalid(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

export function isGuestOrder(request) {
  if (request.body?.guest !== true) return false
  if (request.user?.id) invalid('You are signed in. Refresh to register with your account.', 409)
  return true
}

export function guestContact(body) {
  const city = typeof body.city === 'string' ? body.city.trim().replace(/\s+/g, ' ') : ''
  const country = typeof body.country === 'string' ? body.country.trim().toUpperCase() : ''
  if (!city || city.length > 80) invalid('Enter your city.')
  if (!countries.has(country)) invalid('Select your country.')
  const raw = typeof body.phone === 'string' ? body.phone.trim() : ''
  let phone = raw.replace(/[\s()-]/g, '')
  if (country === 'IN' && /^\d{10}$/.test(phone)) phone = '+91' + phone
  if (raw.length > 30 || !/^\+?[1-9]\d{7,14}$/.test(phone)) {
    invalid('Enter a valid WhatsApp number with its country code.')
  }
  if (!phone.startsWith('+')) phone = '+' + phone
  return { fullName: 'Guest', email: '', phone, city, country }
}

// Guest recovery requires both the private pending UUID and the corresponding
// gateway order ID. Never attach an order to an account based on contact details.
export function ownsPayment(request, pending) {
  if (!pending) return false
  if (pending.user_id != null) {
    return request.body?.guest !== true && String(pending.user_id) === String(request.user?.id)
  }
  return !request.user?.id && request.body?.guest === true &&
    Boolean(pending.razorpay_order_id) && request.body.razorpayOrderId === pending.razorpay_order_id
}
