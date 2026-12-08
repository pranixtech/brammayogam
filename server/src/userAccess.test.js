import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import { config } from './config.js'
import { pool } from './db.js'
import { adminUsersRouter } from './routes/adminUsers.js'
import { userAuthRouter } from './routes/userAuth.js'
import { authenticateUser } from './middleware/authenticateUser.js'

function responseFor(resolve) {
  return {
    statusCode: 200,
    clearedCookie: '',
    status(code) { this.statusCode = code; return this },
    set() { return this },
    clearCookie(name) { this.clearedCookie = name; return this },
    setHeader() { return this },
    append() { return this },
    json(payload) { resolve({ status: this.statusCode, payload, clearedCookie: this.clearedCookie }); return this },
  }
}

function invoke(router, method, url, { cookies = {}, body = {}, query = {} } = {}) {
  return new Promise((resolve, reject) => {
    router.handle({ method, url, cookies, body, query, ip: '127.0.0.1', headers: {}, app: { get: () => false } }, responseFor(resolve), reject)
  })
}

const adminToken = jwt.sign({ username: 'administrator', role: 'admin' }, config.jwtSecret, {
  issuer: 'brahmam-foundation', audience: 'brahmam-admin', algorithm: 'HS256',
})
const userToken = jwt.sign({ id: '17', role: 'user' }, config.jwtSecret, {
  issuer: 'brahmam-foundation', audience: 'brahmam-user', algorithm: 'HS256',
})

test('user search and block actions require admin access and validate the reason', async () => {
  const originalQuery = pool.query
  const calls = []
  pool.query = async (sql, params) => {
    calls.push({ sql, params })
    return { rows: [{ id: '17', fullName: 'Test User', isBlocked: sql.startsWith('UPDATE'), blockedReason: 'Repeated misuse' }] }
  }
  try {
    assert.equal((await invoke(adminUsersRouter, 'GET', '/admin/users')).status, 401)
    assert.equal((await invoke(adminUsersRouter, 'PATCH', '/admin/users/17/access', { cookies: { brahmam_admin: adminToken }, body: { blocked: true, reason: 'x' } })).status, 400)
    assert.equal(calls.length, 0)
    const found = await invoke(adminUsersRouter, 'GET', '/admin/users', { cookies: { brahmam_admin: adminToken }, query: { search: '+91 98765', page: '1' } })
    assert.equal(found.status, 200)
    assert.deepEqual(calls[0].params, ['+91 98765', '9198765', [], 26, 0])
    await invoke(adminUsersRouter, 'GET', '/admin/users', { cookies: { brahmam_admin: adminToken }, query: { search: 'India', page: '1' } })
    assert.ok(calls[1].params[2].includes('IN'))
    const blocked = await invoke(adminUsersRouter, 'PATCH', '/admin/users/17/access', { cookies: { brahmam_admin: adminToken }, body: { blocked: true, reason: 'Repeated misuse' } })
    assert.equal(blocked.status, 200)
    assert.equal(blocked.payload.user.isBlocked, true)
    assert.deepEqual(calls[2].params, ['17', true, 'Repeated misuse', 'administrator'])
    const unblocked = await invoke(adminUsersRouter, 'PATCH', '/admin/users/17/access', { cookies: { brahmam_admin: adminToken }, body: { blocked: false } })
    assert.equal(unblocked.status, 200)
    assert.deepEqual(calls[3].params, ['17', false, '', 'administrator'])
  } finally { pool.query = originalQuery }
})

test('a blocked account loses its existing session and sees the reason at login', async () => {
  const originalQuery = pool.query
  const password = 'example-password'
  pool.query = async (sql) => {
    if (sql.includes('password_hash')) {
      return { rows: [{ id: '17', full_name: 'Test User', password_hash: crypto.scryptSync(password, 'salt', 64).toString('hex'), password_salt: 'salt', is_blocked: true, blocked_reason: 'Repeated misuse' }] }
    }
    return { rows: [{ id: '17', is_blocked: true, blocked_reason: 'Repeated misuse' }] }
  }
  try {
    const middlewareResult = await new Promise((resolve, reject) => {
      authenticateUser({ cookies: { brahmam_user: userToken } }, responseFor(resolve), reject)
    })
    assert.equal(middlewareResult.status, 403)
    assert.equal(middlewareResult.payload.code, 'ACCOUNT_BLOCKED')
    assert.match(middlewareResult.payload.message, /Repeated misuse/)
    assert.equal(middlewareResult.clearedCookie, 'brahmam_user')

    const session = await invoke(userAuthRouter, 'GET', '/auth/session', { cookies: { brahmam_user: userToken } })
    assert.equal(session.status, 403)
    assert.match(session.payload.message, /Repeated misuse/)

    const login = await invoke(userAuthRouter, 'POST', '/auth/login', { body: { identifier: 'test@example.com', password } })
    assert.equal(login.status, 403)
    assert.match(login.payload.message, /Repeated misuse/)

    const resetRequest = await invoke(userAuthRouter, 'POST', '/auth/otp/request', { body: { purpose: 'LOGIN', phone: '+91 98765 43210', password } })
    assert.equal(resetRequest.status, 403)
    assert.doesNotMatch(resetRequest.payload.message, /Repeated misuse/)
  } finally { pool.query = originalQuery }
})
