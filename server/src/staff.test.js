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
  let account
  t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.includes('INSERT INTO staff_accounts')) {
      const [username, password_hash, salt] = args
      account = { id: '1', username, password_hash, salt, version: 1, enabled: true }
      return { rows: [{ id: '1', username, enabled: true }] }
    }
    if (sql.includes('UPDATE staff_accounts')) {
      account.enabled = args[1]
      account.version++
      return { rows: [{ id: account.id, enabled: account.enabled }] }
    }
    if (sql.includes('WHERE username=')) return { rows: [account] }
    assert.match(sql, /AND enabled AND version=/)
    return { rows: account.enabled && args[1] === account.version ? [account] : [] }
  })
  const token = jwt.sign({ username: 'admin' }, config.jwtSecret, { issuer: 'brahmam-foundation', audience: 'brahmam-admin' })
  const admin = 'brahmam_admin=' + token
  const call = (path, cookie, body, method = body ? 'POST' : 'GET') =>
    fetch('http://127.0.0.1:' + server.address().port + path, {
      method, headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
  const credentials = { username: 'helper', password: 'test staff password' }
  assert.equal((await call('/admin/staff', '', credentials)).status, 401)
  assert.equal((await call('/admin/staff', admin, credentials)).status, 201)
  assert.notEqual(account.password_hash, credentials.password)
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
