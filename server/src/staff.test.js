import assert from 'node:assert/strict'
import { once } from 'node:events'
import { test } from 'node:test'
import express from 'express'
import cookieParser from 'cookie-parser'
import jwt from 'jsonwebtoken'
import { config } from './config.js'
import { pool } from './db.js'
import { staffRouter } from './routes/staff.js'

test('staff credentials are admin-only, scoped to staff and invalidated on suspension', async t => {
  const app = express()
  app.use(express.json(), cookieParser(), staffRouter)
  app.use((err, _req, res, next) => err.statusCode ? res.sendStatus(err.statusCode) : next(err))
  const server = app.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => server.close())
  const previous = { blackSmsApiKey: config.blackSmsApiKey, blackSmsSenderId: config.blackSmsSenderId }
  Object.assign(config, { blackSmsApiKey: 'mock', blackSmsSenderId: 'test' })
  t.after(() => Object.assign(config, previous))
  const client = globalThis.fetch
  let otp
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url !== 'https://blacksms.in/sms') return client(url, options)
    const sms = JSON.parse(options.body)
    assert.equal(sms.numbers, '9876543210')
    otp = sms.variables_values
    return Response.json({ status: 1 })
  })
  let challenge
  let account
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('DELETE FROM staff_signup_codes')) return { rows: [] }
    if (sql.includes('INSERT INTO staff_signup_codes')) {
      challenge = args
      return { rows: [{ id: args[1] }] }
    }
    if (sql.includes('INSERT INTO staff_accounts')) {
      const [username, id, digest, admin, password_hash, salt] = challenge
      if (account || id !== args[0] || digest !== args[1] || admin !== args[2]) return { rows: [] }
      account = { id: '1', username, password_hash, salt, version: 1, enabled: true }
      return { rows: [{ id: '1', username, enabled: true }] }
    }
    if (sql.includes('UPDATE staff_accounts')) {
      account.enabled = args[1]
      account.version++
      return { rows: [{ id: account.id, enabled: account.enabled }] }
    }
    if (sql.includes('WHERE username=')) return { rows: account ? [account] : [] }
    assert.match(sql, /AND enabled AND version=/)
    return { rows: account.enabled && args[1] === account.version ? [account] : [] }
  })
  const token = jwt.sign({ username: 'admin' }, config.jwtSecret, { issuer: 'brahmam-foundation', audience: 'brahmam-admin' })
  const admin = 'brahmam_admin=' + token
  const call = (path, cookie, body, method = body ? 'POST' : 'GET') =>
    fetch('http://127.0.0.1:' + server.address().port + path, {
      method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  const credentials = { username: '9876543210', password: '12345678' }
  const start = '/admin/staff/otp'
  assert.equal((await call(start, admin, { ...credentials, username: 'helper' })).status, 400)
  assert.equal((await call(start, admin, { ...credentials, password: '1234567' })).status, 400)
  assert.equal((await call(start, '', credentials)).status, 401)
  assert.equal((await call('/admin/staff', admin, credentials)).status, 400)
  const pending = await call(start, admin, credentials)
  assert.equal(pending.headers.get('set-cookie'), null)
  const { challengeId } = await pending.json()
  assert.match(otp, /^\d{6}$/)
  assert.equal((await call('/admin/staff', admin, { challengeId, code: '000000' })).status, 400)
  assert.equal(account, undefined)
  assert.equal((await call('/admin/staff', admin, { challengeId, code: otp })).status, 201)
  assert.equal((await call('/admin/staff', admin, { challengeId, code: otp })).status, 400)
  assert.notEqual(account.password_hash, credentials.password)
  assert.equal(account.username, '+919876543210')
  assert.equal((await call('/staff/login', '', { ...credentials, password: 'incorrect' })).status, 401)
  const login = await call('/staff/login', '', credentials)
  const cookie = login.headers.get('set-cookie').split(';')[0]
  assert.equal((await call('/staff/session', cookie)).status, 200)
  assert.equal((await call('/admin/staff', cookie)).status, 401)
  assert.equal((await call('/admin/staff', cookie.replace('brahmam_staff=', 'brahmam_admin='))).status, 401)
  assert.equal((await call('/staff/session', 'brahmam_staff=' + token)).status, 401)
  for (const enabled of [false, true]) {
    assert.equal((await call('/admin/staff/1', admin, { enabled }, 'PATCH')).status, 200)
    assert.equal((await call('/staff/session', cookie)).status, 401)
  }
})
