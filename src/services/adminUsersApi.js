import { request } from './apiClient'

export function getAdminUsers(search = '', page = 1, signal) {
  const query = new URLSearchParams({ search, page: String(page) })
  return request(`/api/admin/users?${query}`, { signal, cache: 'no-store' })
}

export function setAdminUserAccess(id, blocked, reason = '') {
  return request(`/api/admin/users/${encodeURIComponent(id)}/access`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocked, reason }),
  })
}
