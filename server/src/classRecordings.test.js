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
  const attendance = course + '/attendance/15'
  const user = { cookie: cookie('user') }

  await t.test('visitors have no playback and members cannot administer recordings', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('Unexpected database access') })
    for (const url of [list, video]) assert.equal((await fetch(url)).status, 401)
    for (const [url, method] of [[admin, 'GET'], [course, 'POST'], [attendance, 'PATCH'],
      [admin + '/9/video', 'GET'], [admin + '/9', 'DELETE']]) {
      assert.equal((await fetch(url, { method, headers: user })).status, 401)
    }
  })

  await t.test('only an explicit boolean can change a linked registration for this class', async t => {
    const query = t.mock.method(pool, 'query', async (sql, args) => {
      assert.match(sql, /class_id = \$2 AND user_id IS NOT NULL/)
      assert.match(sql, /payment_status IN \('VERIFIED', 'APPROVED'\)/)
      assert.deepEqual(args, ['15', '7', false])
      return { rowCount: 1 }
    })
    const update = (attended) => fetch(attendance, {
      method: 'PATCH', headers: { cookie: cookie('admin'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ attended }),
    })
    assert.equal((await update('false')).status, 400)
    assert.equal((await update(false)).status, 204)
    assert.equal(query.mock.callCount(), 1)
  })

  await t.test('the list and each video range require current attendance on the same class', async t => {
    let attended = false
    const privateDir = path.join(directory, '.class-recordings')
    await fs.mkdir(privateDir, { recursive: true })
    await fs.writeFile(path.join(privateDir, 'test.mp4'), '0123456789')
    t.mock.method(pool, 'query', async (sql, args) => {
      if (sql.includes('FROM user_accounts')) return { rows: [{ is_blocked: false }] }
      assert.match(sql, /r.class_id = v.class_id AND r.user_id = \$1/)
      assert.match(sql, /r.attended_at IS NOT NULL/)
      assert.match(sql, /payment_status IN \('VERIFIED', 'APPROVED'\)/)
      assert.equal(args[0], '12')
      if (!attended) return { rows: [] }
      assert.deepEqual(args, ['12', '9'])
      return { rows: [{ file_name: 'test.mp4' }] }
    })
    assert.deepEqual(await (await fetch(list, { headers: user })).json(), { recordings: [] })
    const seek = () => fetch(video, { headers: { ...user, Range: 'bytes=3-5' } })
    assert.equal((await seek()).status, 404)
    attended = true
    const result = await seek()
    assert.equal(result.status, 206)
    assert.match(result.headers.get('cache-control'), /no-store/)
    assert.equal(await result.text(), '345')
    attended = false
    assert.equal((await seek()).status, 404)
    for (const folder of ['.class-recordings', '%2eclass-recordings']) {
      const direct = await fetch(origin + '/uploads/' + folder + '/test.mp4')
      assert.ok([403, 404].includes(direct.status))
    }
  })
})
