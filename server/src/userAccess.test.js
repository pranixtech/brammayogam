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
    cookie(name) { this.sessionCookie = name; return this },
    status(code) { this.statusCode = code; return this },
    set() { return this },
    clearCookie(name) { this.clearedCookie = name; return this },
    setHeader() { return this },
    append() { return this },
    json(payload) { resolve({ status: this.statusCode, payload, clearedCookie: this.clearedCookie, sessionCookie: this.sessionCookie }); return this },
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

test('SMS cannot request a signup code or finish a previous registration challenge', async t => {
  t.mock.method(pool, 'query', () => { throw new Error('Unexpected lookup') })
  const body = { purpose: 'REGISTER', phone: '9876543210', fullName: 'New User', email: 'test@example.com', password: 'example-password', city: 'Chennai', country: 'IN' }
  const rejected = await invoke(userAuthRouter, 'POST', '/auth/otp/request', { body })
  assert.equal(rejected.status, 400)
  assert.match(rejected.payload.message, /Google/)
  const query = async sql => {
    if (sql.startsWith('SELECT')) return { rows: [{ purpose: 'REGISTER', delivery_channel: 'SMS' }] }
    assert.ok(['BEGIN', 'ROLLBACK'].includes(sql))
  }
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }))
  const result = await invoke(userAuthRouter, 'POST', '/auth/otp/verify', { body: { challengeId: crypto.randomUUID(), otp: '123456' } })
  assert.equal(result.status, 400)
  assert.equal(result.sessionCookie, undefined)
  assert.match(result.payload.message, /no longer valid/)
})

test('a password reset can still update an existing mobile account', async t => {
  const settings = { blackSmsApiKey: 'test', blackSmsSenderId: 'test', blackSmsSmsRoute: 1 }
  for (const [key, value] of Object.entries(settings)) {
    const original = config[key]
    config[key] = value
    t.after(() => { config[key] = original })
  }
  let challenge
  let otp
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    otp = JSON.parse(options.body).variables_values
    return Response.json({ status: 1 })
  })
  const phone = '919876543210'
  const query = async (sql, params) => {
    if (sql.includes('INSERT INTO user_otp_challenges')) {
      assert.match(sql, /'SMS', 'LOGIN'/)
      challenge = { id: params[0], phone: params[1], delivery_channel: 'SMS', purpose: 'LOGIN', password_hash: params[2], password_salt: params[3], otp_hash: params[4], expires_at: Date.now() + 60000, attempts: 0 }
    }
    if (sql.startsWith('SELECT * FROM user_otp_challenges')) return { rows: [challenge] }
    if (sql.startsWith('UPDATE user_accounts')) assert.deepEqual(params, [challenge.password_hash, challenge.password_salt, phone])
    assert.doesNotMatch(sql, /INSERT INTO user_accounts/)
    return { rows: [{ id: 17, phone }] }
  }
  t.mock.method(pool, 'query', query)
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }))
  const requested = await invoke(userAuthRouter, 'POST', '/auth/otp/request', { body: { phone, purpose: 'LOGIN', password: 'test-password' } })
  assert.equal(requested.status, 201)
  const verified = await invoke(userAuthRouter, 'POST', '/auth/otp/verify', { body: { challengeId: requested.payload.challengeId, otp } })
  assert.equal(verified.sessionCookie, 'brahmam_user')
  assert.equal(verified.payload.user.id, '17')
})

test('Google continuation requires a verified identity and only new members complete a profile', async t => {
  const originalProject = config.firebaseProjectId
  const originalToken = config.whatsappCloudAccessToken
  config.firebaseProjectId = 'local-test'
  config.whatsappCloudAccessToken = ''
  t.after(() => {
    config.firebaseProjectId = originalProject
    config.whatsappCloudAccessToken = originalToken
  })
  const now = Math.floor(Date.now() / 1000)
  const identity = {
    sub: 'google-test', email: 'Test@example.com', name: 'Test User', email_verified: false,
    iat: now, auth_time: now, firebase: { sign_in_provider: 'google.com' },
  }
  t.mock.method(globalThis, 'fetch', async () => Response.json({ test: 'BEGIN CERTIFICATE' }))
  t.mock.method(jwt, 'decode', () => ({ header: { kid: 'test', alg: 'RS256' } }))
  t.mock.method(jwt, 'verify', () => identity)
  const writes = []
  let existing
  const query = async (sql, params) => {
    if (sql.startsWith('SELECT')) {
      const match = sql.includes('WHERE firebase_uid') ? existing?.firebase_uid === params[0] : existing?.email === params[0]
      return { rows: match ? [existing] : [] }
    }
    if (sql.startsWith('INSERT') || sql.startsWith('UPDATE')) {
      writes.push({ sql, params })
      return { rows: [existing || { id: 17, full_name: params[0], email: params[1], whatsapp_number: params[3] }] }
    }
    assert.ok(['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql))
  }
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }))
  const google = (data = {}) => invoke(userAuthRouter, 'POST', '/auth/firebase/google', {
    body: { mode: 'CONTINUE', idToken: 't'.repeat(120), ...data },
  })
  assert.equal((await google()).status, 401)
  identity.email_verified = true
  const step = await google()
  assert.equal(step.sessionCookie, undefined)
  assert.deepEqual(step.payload, { needsRegistration: true, profile: { fullName: 'Test User', email: 'test@example.com' } })
  assert.equal((await google({ mode: 'REGISTER' })).status, 400)
  assert.equal(writes.length, 0)
  const profile = { mode: 'REGISTER', city: 'Chennai', country: 'IN', whatsappNumber: '+919876543210', password: 'example-password' }
  const registered = await google(profile)
  assert.equal(registered.sessionCookie, 'brahmam_user')
  assert.match(writes[0].sql, /^INSERT/)
  assert.deepEqual(writes[0].params.slice(0, 6), ['Test User', 'test@example.com', 'google-test', '919876543210', 'Chennai', 'IN'])
  assert.notEqual(writes[0].params[6], profile.password)

  existing = { id: 17, email: 'test@example.com', full_name: 'Legacy User', phone: '919876543210' }
  const login = await google()
  assert.equal(login.sessionCookie, 'brahmam_user')
  assert.equal(login.payload.user.fullName, 'Legacy User')
  assert.deepEqual(writes[1].params, ['google-test', 'test@example.com', 17])
  existing.firebase_uid = identity.sub
  assert.equal((await google()).sessionCookie, 'brahmam_user')
  assert.equal((await google(profile)).sessionCookie, 'brahmam_user')
  for (const write of writes.slice(1)) {
    assert.match(write.sql, /^UPDATE/)
    assert.doesNotMatch(write.sql, /password_hash|password_salt|city =|country =|whatsapp_number =/)
  }
  existing.is_blocked = true
  existing.blocked_reason = 'Account suspended'
  const blocked = await google()
  assert.equal(blocked.status, 403)
  assert.match(blocked.payload.message, /Account suspended/)
  assert.equal(blocked.sessionCookie, undefined)
  existing.firebase_uid = 'another-identity'
  assert.equal((await google()).status, 409)
  assert.equal(writes.length, 4)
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
