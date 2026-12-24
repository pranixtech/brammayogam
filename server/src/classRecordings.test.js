import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import { config } from './config.js'
import { pool } from './db.js'

const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'recordings-test-'))
config.uploadDirectory = directory
config.registrationPaymentDirectory = path.join(directory, 'registration-payments')
const { createApp } = await import('./app.js')

function cookie(role) {
  const token = jwt.sign({ id: '12', role }, config.jwtSecret, {
    issuer: 'brahmam-foundation', audience: 'brahmam-' + role,
  })
  return 'brahmam_' + role + '=' + token
}

test('class recording access', async t => {
  const server = (await createApp()).listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    await fs.rm(directory, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port
  const list = origin + '/api/class-recordings'
  const video = list + '/9/video'
  const admin = origin + '/api/admin/class-recordings'
  const course = admin + '/classes/7'
  const settings = course + '/access'
  const user = { cookie: cookie('user') }

  await t.test('visitors have no playback and members cannot administer recordings', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('Unexpected database access') })
    for (const url of [list, list + '/purchases', video]) assert.equal((await fetch(url)).status, 401)
    for (const [url, method] of [[admin, 'GET'], [course, 'POST'], [settings, 'PUT'],
      [course + '/schedule', 'PUT'], [course + '/sessions/9/price', 'PUT'],
      [admin + '/9/video', 'GET'], [admin + '/9', 'DELETE']]) {
      assert.equal((await fetch(url, { method, headers: user })).status, 401)
    }
  })

  await t.test('code validation works before login but never grants a user session', async t => {
    const accessId = '11223344-5566-7788-9900-aabbccddeeff'
    t.mock.method(pool, 'query', async (sql, [code, classId]) => {
      assert.equal(classId, '7')
      assert.match(sql, /class_id::text = \$2/)
      assert.match(sql, /expires_at > NOW\(\)/)
      return { rows: code === 'ABCDEF1234567890' ? [{ access_id: accessId, expires_at: new Date(Date.now() + 60000) }] : [] }
    })
    const enter = (code) => fetch(list + '/access', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code, classId: '7' }),
    })
    assert.equal((await enter('ffffffffffffffff')).status, 400)
    const accepted = await enter('abcd-ef12-3456-7890')
    assert.equal(accepted.status, 204)
    const cookie = accepted.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly/)
    assert.ok(!cookie.includes('ABCDEF1234567890'))
    assert.equal((await fetch(video, { headers: { cookie: cookie.split(';')[0] } })).status, 401)
  })

  await t.test('only valid future expiries and prices can be saved', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('Invalid input should be rejected before querying') })
    const update = (body) => fetch(settings, {
      method: 'PUT', headers: { cookie: cookie('admin'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ expiresAt: new Date(Date.now() + 60000), ...body }),
    })
    for (const body of [{ priceInr: -1 }, { priceInr: 0, priceUsd: 200 }, { priceInr: 100, expiresAt: '2020-01-01' }]) {
      assert.equal((await update(body)).status, 400)
    }
  })

  await t.test('require purchase or an active free offer on each video range', async t => {
    let paid = false
    const privateDir = path.join(directory, '.class-recordings')
    await fs.mkdir(privateDir, { recursive: true })
    await fs.writeFile(path.join(privateDir, 'test.mp4'), '0123456789')
    t.mock.method(pool, 'query', async (sql, args) => {
      if (sql.includes('FROM user_accounts')) return { rows: [{ is_blocked: false }] }
      assert.match(sql, /p.class_id = v.class_id/)
      assert.match(sql, /p.paid_at IS NOT NULL/)
      assert.match(sql, /p.recording_id = v.id/)
      assert.match(sql, /o.access_id = \$2 AND o.expires_at > NOW/)
      assert.match(sql, /COALESCE\(v.price_inr, o.price_inr\) = 0/)
      assert.match(sql, /recordings_delete_at > NOW/)
      assert.deepEqual(args, ['12', null, '9'])
      return { rows: paid ? [{ file_name: 'test.mp4' }] : [] }
    })
    const seek = () => fetch(video, { headers: { ...user, Range: 'bytes=3-5' } })
    assert.equal((await seek()).status, 404)
    paid = true
    const result = await seek()
    assert.equal(result.status, 206)
    assert.match(result.headers.get('cache-control'), /no-store/)
    assert.equal(await result.text(), '345')
    paid = false
    assert.equal((await seek()).status, 404)
    for (const folder of ['.class-recordings', '%2eclass-recordings']) {
      const direct = await fetch(origin + '/uploads/' + folder + '/test.mp4')
      assert.ok([403, 404].includes(direct.status))
    }
  })
})
