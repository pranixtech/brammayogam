export function readPaymentAttempt(key) {
  try { return JSON.parse(sessionStorage.getItem(key) || 'null') } catch { return null }
}

export function savePaymentAttempt(key, value) {
  try { sessionStorage.setItem(key, JSON.stringify(value)) } catch { /* Storage may be disabled. */ }
}

export function clearPaymentAttempt(key) {
  try { sessionStorage.removeItem(key) } catch { /* Storage may be disabled. */ }
}
