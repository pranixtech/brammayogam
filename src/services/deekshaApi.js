import { request } from './apiClient'

export function getDeekshaPrograms(signal) {
  return request('/api/deeksha-programs', { signal, cache: 'no-store' })
}

export function submitDeekshaSelection(details) {
  return request('/api/deeksha-submissions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function getAdminDeekshaPrograms(signal) {
  return request('/api/admin/deeksha-programs', { signal, cache: 'no-store' })
}

function createProgramFormData(details) {
  const formData = new FormData()
  formData.append('title', details.title)
  formData.append('subtitle', details.subtitle)
  formData.append('description', details.description)
  formData.append('meetingUrl', details.meetingUrl)
  formData.append('benefits', JSON.stringify(details.benefits))
  formData.append('sortOrder', String(details.sortOrder))
  formData.append('isPublished', String(details.isPublished))
  if (details.image) formData.append('image', details.image)
  return formData
}

export function createDeekshaProgram(details) {
  return request('/api/admin/deeksha-programs', {
    method: 'POST',
    body: createProgramFormData(details),
  })
}

export function updateDeekshaProgram(id, details) {
  return request(`/api/admin/deeksha-programs/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: createProgramFormData(details),
  })
}

export function deleteDeekshaProgram(id) {
  return request(`/api/admin/deeksha-programs/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

export function getAdminDeekshaSubmissions(search = '', signal) {
  const query = search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''
  return request(`/api/admin/deeksha-submissions${query}`, { signal, cache: 'no-store' })
}
