import { request } from './apiClient'

export function createRegistrationPaymentOrder(details) {
  return request('/api/registrations/payment-order', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function confirmRegistrationPayment(details) {
  return request('/api/registrations/payment-verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function checkRegistrationPayment(details) {
  return request('/api/registrations/payment-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(details),
  })
}

export function getFeedback(signal) {
  return request('/api/feedback', { signal, cache: 'no-store' })
}

export function getAdminRegistrations({ page, search = '', classId = '', paymentStatus = '', dateFrom = '', dateTo = '', sortBy = 'createdAt', sortDirection = 'desc' }, signal) {
  const parameters = new URLSearchParams({ page: String(page) })
  if (search.trim()) parameters.set('search', search.trim())
  if (classId) parameters.set('classId', classId)
  if (paymentStatus) parameters.set('paymentStatus', paymentStatus)
  if (dateFrom) parameters.set('dateFrom', dateFrom)
  if (dateTo) parameters.set('dateTo', dateTo)
  parameters.set('sortBy', sortBy)
  parameters.set('sortDirection', sortDirection)
  return request(`/api/admin/registrations?${parameters}`, { signal, cache: 'no-store' })
}

export function verifyRegistrationPayment(id) {
  return request(`/api/admin/registrations/${encodeURIComponent(id)}/verify-payment`, { method: 'PATCH' })
}

export function approveRegistration(id) {
  return request(`/api/admin/registrations/${encodeURIComponent(id)}/approve`, { method: 'PATCH' })
}

export function undoRegistrationPaymentVerification(id, password) {
  return request(`/api/admin/registrations/${encodeURIComponent(id)}/undo-verification`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
}

export function deleteAdminRegistration(id, password) {
  return request(`/api/admin/registrations/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  })
}

export function getAdminFeedback(signal) {
  return request('/api/admin/feedback', { signal, cache: 'no-store' })
}

export function createAdminFeedback(details) {
  const formData = new FormData()
  formData.append('translations', JSON.stringify(details.translations))
  Object.entries(details).forEach(([key, value]) => {
    if (key === 'translations') return
    if (value === null || value === undefined) return
    formData.append(key, value instanceof File ? value : String(value))
  })
  return request('/api/admin/feedback', {
    method: 'POST',
    body: formData,
  })
}

export function updateAdminFeedback(id, details) {
  const formData = new FormData()
  formData.append('translations', JSON.stringify(details.translations))
  Object.entries(details).forEach(([key, value]) => {
    if (key === 'translations') return
    if (value === null || value === undefined) return
    formData.append(key, value instanceof File ? value : String(value))
  })
  return request(`/api/admin/feedback/${id}`, {
    method: 'PUT',
    body: formData,
  })
}

export function deleteAdminFeedback(id) {
  return request(`/api/admin/feedback/${id}`, { method: 'DELETE' })
}

const classLinksPath = '/api/admin/registrations/class-links'

export function getClassLinkDefaults(classId, signal) {
  return request(`${classLinksPath}/defaults/${encodeURIComponent(classId)}`, { signal, cache: 'no-store' })
}

export function saveClassLinkDefaults(classId, details) {
  return request(`${classLinksPath}/defaults/${encodeURIComponent(classId)}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(details),
  })
}

const invitePath = staff => staff ? '/api/staff/class-links' : classLinksPath

export function previewClassLinks(scope, signal) {
  return request(`${invitePath(scope.staff)}/preview`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(scope), signal,
  })
}

export function sendClassLinks(payload) {
  return request(invitePath(payload.staff), {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  })
}

export function getClassLinkBatch(batchId, signal, staff) {
  return request(`${invitePath(staff)}/${encodeURIComponent(batchId)}`, { signal, cache: 'no-store' })
}
