import { request } from './apiClient'

export function requestUserOtp({ phone, purpose, fullName, email, city, country, password }) {
  return request('/api/auth/otp/request', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone, purpose, fullName, email, city, country, password }),
  })
}

export async function verifyUserOtp({ challengeId, otp, whatsappNumber }) {
  const result = await request('/api/auth/otp/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, otp, whatsappNumber }),
  })
  notifyAuthChanged()
  return result
}

export function getUserSession() {
  return request('/api/auth/session', { cache: 'no-store' })
}

export async function completeFirebaseGoogleAuth({ idToken, mode, city, country, whatsappNumber, password }) {
  const result = await request('/api/auth/firebase/google', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ idToken, mode, city, country, whatsappNumber, password }),
  })
  notifyAuthChanged()
  return result
}

function notifyAuthChanged() {
  window.dispatchEvent(new Event('brahmam:auth-changed'))
}

export async function loginUser({ identifier, password }) {
  const result = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  })
  notifyAuthChanged()
  return result
}

export async function logoutUser() {
  const result = await request('/api/auth/logout', { method: 'POST' })
  notifyAuthChanged()
  return result
}
