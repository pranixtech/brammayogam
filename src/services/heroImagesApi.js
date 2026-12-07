import { request } from './apiClient'

const UPDATED_KEY = 'brahmam-hero-images-updated'
const UPDATED_EVENT = 'brahmam:hero-images-updated'

export function getHeroImages(signal) {
  return request('/api/hero-images', { signal, cache: 'no-store' })
}

export function uploadHeroImages(formData) {
  return request('/api/admin/hero-images', { method: 'POST', body: formData })
}

export function deleteHeroImage(id) {
  return request(`/api/admin/hero-images/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function notifyHeroImagesUpdated() {
  window.dispatchEvent(new Event(UPDATED_EVENT))
  try {
    window.localStorage.setItem(UPDATED_KEY, String(Date.now()))
  } catch {
    // The current tab still receives the event.
  }
}

export function subscribeToHeroImages(callback) {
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
