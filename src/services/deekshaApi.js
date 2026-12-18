import { request } from './apiClient'

export function getDeekshaPrograms(signal) {
  return request('/api/deeksha-programs', { signal, cache: 'no-store' })
}

export function createDeekshaPaymentOrder(details) {
  return request('/api/deeksha-submissions/payment-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function confirmDeekshaPayment(details) {
  return request('/api/deeksha-submissions/payment-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function checkDeekshaPayment(details) {
  return request('/api/deeksha-submissions/payment-status', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(details),
  })
}

export function getAdminDeekshaPrograms(signal) {
  return request('/api/admin/deeksha-programs', { signal, cache: 'no-store' })
}

function createProgramFormData(details) {
  const formData = new FormData()
  formData.append('translations', JSON.stringify(details.translations))
  formData.append('meetingUrl', details.meetingUrl)
  formData.append('feeAmount', String(details.feeAmount))
  formData.append('feeUsd', String(details.feeUsd ?? ''))
  formData.append('nonRefundable', String(details.nonRefundable))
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
