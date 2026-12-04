import { request } from './apiClient'

export function getUserDashboard(signal) {
  return request('/api/account/dashboard', { signal, cache: 'no-store' })
}

export function updateUserWhatsapp(whatsappNumber) {
  return request('/api/account/whatsapp', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ whatsappNumber }),
  })
}
