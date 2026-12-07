import { request } from './apiClient'

export function getEntryPopup(signal) {
  return request('/api/entry-popup', { signal, cache: 'no-store' })
}

export function uploadEntryPopup(formData) {
  return request('/api/admin/entry-popup', { method: 'POST', body: formData })
}

export function deleteEntryPopup() {
  return request('/api/admin/entry-popup', { method: 'DELETE' })
}
