import { config } from './config.js'

export const USER_COOKIE_NAME = 'brahmam_user'
export const ACCOUNT_BLOCKED_CODE = 'ACCOUNT_BLOCKED'

export function blockedAccountMessage(reason) {
  return `Your account has been blocked. Reason: ${String(reason || 'Please contact the site administrator.').trim()}`
}

export function blockedAccountError(reason) {
  return Object.assign(new Error(blockedAccountMessage(reason)), { statusCode: 403, code: ACCOUNT_BLOCKED_CODE })
}

export function sendBlockedAccount(response, reason) {
  response.clearCookie(USER_COOKIE_NAME, { path: '/', sameSite: 'lax', secure: config.cookieSecure })
  return response.status(403).json({ code: ACCOUNT_BLOCKED_CODE, message: blockedAccountMessage(reason) })
}
