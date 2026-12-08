export async function request(path, options = {}) {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
  })

  if (response.status === 204) return null

  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    const error = new Error(payload.message ?? 'Unable to complete the request.')
    error.status = response.status
    error.code = payload.code
    throw error
  }
  return payload
}
