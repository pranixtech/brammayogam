import { request } from './apiClient'

export function submitAppointmentRequest(details) {
  return request('/api/appointments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}
