import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { pool } from '../db.js'
import { USER_COOKIE_NAME, sendBlockedAccount } from '../userAccess.js'

export { USER_COOKIE_NAME } from '../userAccess.js'

async function checkedUser(request, response, next, optional) {
  const token = request.cookies[USER_COOKIE_NAME]
  if (!token) return optional ? next() : response.status(401).json({ message: 'User authentication required.' })

  try {
    request.user = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'],
      issuer: 'brahmam-foundation',
      audience: 'brahmam-user',
    })
    const { rows } = await pool.query('SELECT is_blocked, blocked_reason, firebase_uid FROM user_accounts WHERE id = $1', [request.user.id])
    if (!rows[0]) {
      request.user = null
      response.clearCookie(USER_COOKIE_NAME, { path: '/', sameSite: 'lax', secure: config.cookieSecure })
      return response.status(401).json({ message: 'User account not found.' })
    }
    if (rows[0].is_blocked) {
      request.user = null
      return sendBlockedAccount(response, rows[0].blocked_reason)
    }
    request.user.googleLinked = Boolean(rows[0].firebase_uid)
    return next()
  } catch (error) {
    if (!['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) return next(error)
    request.user = null
    return optional ? next() : response.status(401).json({ message: 'Your login session has expired.' })
  }
}

export function authenticateUser(request, response, next) {
  return checkedUser(request, response, next, false)
}

export function optionallyAuthenticateUser(request, response, next) {
  return checkedUser(request, response, next, true)
}
