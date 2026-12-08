import { request } from './apiClient'

const UPDATED_KEY = 'brahmam-spiritual-image-updated'
const UPDATED_EVENT = 'brahmam:spiritual-image-updated'

export function getSpiritualImage(signal) {
  return request('/api/spiritual-image', { signal, cache: 'no-store' })
}

export function uploadSpiritualImage(formData) {
  return request('/api/admin/spiritual-image', { method: 'POST', body: formData })
}

export function restoreDefaultSpiritualImage() {
  return request('/api/admin/spiritual-image', { method: 'DELETE' })
}

export function updateSpiritualImageDescription(translations) {
  return request('/api/admin/spiritual-image/description', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ translations }),
  })
}

export function notifySpiritualImageUpdated() {
  window.dispatchEvent(new Event(UPDATED_EVENT))
  try {
    window.localStorage.setItem(UPDATED_KEY, String(Date.now()))
  } catch {
    // The current tab still receives the event.
  }
}

export function subscribeToSpiritualImage(callback) {
  const handleStorage = (event) => {
    if (event.key === UPDATED_KEY && event.newValue) callback()
  }
  window.addEventListener(UPDATED_EVENT, callback)
  window.addEventListener('storage', handleStorage)
  return () => {
    window.removeEventListener(UPDATED_EVENT, callback)
    window.removeEventListener('storage', handleStorage)
  }
}
