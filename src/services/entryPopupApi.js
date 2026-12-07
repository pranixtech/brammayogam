import { request } from './apiClient'

export function getEntryPopup(signal) {
  return request('/api/entry-popup', { signal, cache: 'no-store' })
}

export function publishEntryPopup(classId) {
  return request('/api/admin/entry-popup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ classId }),
  })
}

export function deleteEntryPopup() {
  return request('/api/admin/entry-popup', { method: 'DELETE' })
}
