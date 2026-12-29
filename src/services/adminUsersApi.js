import { request } from './apiClient'

export function getUsers({ search, page, type, staff, signal }) {
  const query = new URLSearchParams({ search, type, page: String(page) })
  return request(`/api/${staff ? 'staff' : 'admin'}/users?${query}`, { signal, cache: 'no-store' })
}

export function setAdminUserAccess(id, blocked, reason = '') {
  return request(`/api/admin/users/${encodeURIComponent(id)}/access`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ blocked, reason }),
  })
}
