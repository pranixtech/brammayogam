import assert from 'node:assert/strict'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import sharp from 'sharp'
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

  await t.test('all recording endpoints require a Google-linked account, even with an access code', async t => {
    let firebaseUid = null
    t.mock.method(pool, 'query', async (sql, params) => {
      assert.match(sql, /firebase_uid.*FROM user_accounts WHERE id = \$1/)
      assert.deepEqual(params, ['12'])
      return { rows: [{ id: '12', is_blocked: false, firebase_uid: firebaseUid }] }
    })
    for (const [url, method] of [[list, 'GET'], [list + '/catalog', 'GET'], [list + '/purchases', 'GET'],
      [video, 'GET'], [list + '/9/cover', 'GET'], [list + '/access', 'POST'], [list + '/order', 'POST'], [list + '/confirm', 'POST']]) {
      const pass = 'recording_access=11223344-5566-7788-9900-aabbccddeeff'
      assert.equal((await fetch(url, { method, headers: { cookie: pass } })).status, 401)
      const response = await fetch(url, { method, headers: { cookie: user.cookie + '; ' + pass } })
      assert.equal(response.status, 403)
      assert.equal((await response.json()).code, 'GOOGLE_REQUIRED')
    }
    const session = async () => (await (await fetch(origin + '/api/auth/session', { headers: user })).json()).user
    assert.equal((await session()).googleLinked, false)
    firebaseUid = 'linked-google-user'
    const account = await session()
    assert.equal(account.googleLinked, true)
    assert.ok(!('firebase_uid' in account))
  })

  await t.test('members cannot administer recordings', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('Unexpected database access') })
    for (const [url, method] of [[admin, 'GET'], [course, 'POST'], [settings, 'PUT'],
      [course + '/sessions/9/price', 'PUT'],
      [admin + '/9/video', 'GET'], [admin + '/9/cover', 'GET'], [admin + '/9', 'DELETE']]) {
      assert.equal((await fetch(url, { method, headers: user })).status, 401)
    }
  })

  await t.test('admin video uploads accept optional per-session covers and discard rejected files', async t => {
    // Only stub the video probe. Send real multipart requests and decode the stored covers.
    const previousPath = process.env.PATH
    await fs.writeFile(path.join(directory, 'ffprobe'), '#!/bin/sh\necho \'{"streams":[{"codec_type":"video"}]}\'\n', { mode: 0o700 })
    process.env.PATH = directory + path.delimiter + previousPath
    t.after(() => { process.env.PATH = previousPath })
    const privateDir = path.join(directory, '.class-recordings')
    const stored = []
    t.mock.method(pool, 'query', async (sql, [, title, video, priceInr, cover]) => {
      assert.match(sql, /INSERT INTO class_recordings/)
      assert.match(sql, /cover_file_name/)
      stored.push({ video, cover })
      return { rows: [{ id: String(stored.length), title, priceInr }] }
    })
    const upload = (cover, format = 'png') => {
      const body = new FormData()
      body.set('title', 'Practice')
      body.set('priceInr', '12500')
      body.set('video', new Blob(['movie'], { type: 'video/mp4' }), 'sample.mp4')
      if (cover) body.set('cover', new Blob([cover], { type: 'image/' + format }), 'cover.' + format)
      return fetch(course, { method: 'POST', headers: { cookie: cookie('admin') }, body })
    }
    const image = format => sharp({ create: { width: 32, height: 18, channels: 3, background: 'white' } })
      .toFormat(format).toBuffer()
    const png = await image('png')
    const oversized = Buffer.alloc(5 * 1024 * 1024 + 1)
    png.copy(oversized)
    for (const [bytes, format] of [['invalid', 'png'], [png, 'jpeg'], [png, 'gif'], [oversized, 'png']]) {
      assert.equal((await upload(bytes, format)).status, 400)
    }
    assert.equal(stored.length, 0)
    assert.equal((await upload()).status, 201)
    assert.equal(stored[0].cover, null)
    for (const format of ['jpeg', 'png', 'webp']) {
      assert.equal((await upload(await image(format), format)).status, 201)
      const { cover } = stored.at(-1)
      assert.match(cover, /^[\w-]+\.webp$/)
      assert.equal((await sharp(path.join(privateDir, cover)).metadata()).format, 'webp')
    }
    const files = stored.flatMap(({ video, cover }) => cover ? [video, cover] : [video])
    assert.deepEqual((await fs.readdir(privateDir)).sort(), files.sort())

    const headers = { cookie: cookie('admin') }
    const start = (size, auth = headers) => fetch(course + '/uploads', {
      method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ size, type: 'video/mp4' }),
    })
    assert.equal((await start(5, {})).status, 401)
    assert.equal((await start(2 * 1024 ** 3 + 1)).status, 400)
    const { token } = await (await start(5)).json()
    const chunk = (offset, body) => fetch(course + '/uploads/' + token + '/' + offset, {
      method: 'PUT', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body,
    })
    const finish = () => {
      const body = new FormData()
      body.set('uploadToken', token)
      body.set('priceInr', '0')
      return fetch(course, { method: 'POST', headers, body })
    }
    assert.equal((await finish()).status, 409)
    assert.equal((await chunk(1, 'ovie')).status, 400)
    assert.equal((await chunk(0, 'movie')).status, 204)
    assert.equal((await chunk(0, 'movie')).status, 204)
    assert.equal((await finish()).status, 201)
    assert.equal((await finish()).status, 409)
    assert.equal(await fs.readFile(path.join(privateDir, stored.at(-1).video), 'utf8'), 'movie')

  })

  await t.test('admins cannot override the automatic video deadline through the former playlist schedule', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('The retired schedule must not write to the database') })
    const response = await fetch(course + '/schedule', {
      method: 'PUT', headers: { cookie: cookie('admin'), 'Content-Type': 'application/json' },
      body: JSON.stringify({ deleteAt: null }),
    })
    assert.equal(response.status, 404)
  })

  await t.test('a class code grants only the requested session after Google signup, never a login', async t => {
    const accessId = '11223344-5566-7788-9900-aabbccddeeff'
    const grants = []
    t.mock.method(pool, 'query', async (sql, args) => {
      if (sql.includes('FROM user_accounts')) return { rows: [{ firebase_uid: 'linked-google-user' }] }
      if (sql.includes('SELECT v.file_name')) {
        const [, grant, id] = args
        grants.push([id, grant])
        return { rows: [] }
      }
      const [code, classId, recordingId] = args
      assert.equal(classId, '7')
      assert.equal(recordingId, '9')
      assert.match(sql, /class_id::text = \$2/)
      assert.match(sql, /v.id::text = \$3/)
      assert.match(sql, /v\.delete_at > clock_timestamp\(\)/)
      assert.match(sql, /expires_at > clock_timestamp\(\)/)
      return { rows: code === 'ABCDEF1234567890' ? [{ access_id: accessId, expires_at: new Date(Date.now() + 60000) }] : [] }
    })
    const enter = (code, recordingId) => fetch(list + '/access', {
      method: 'POST', headers: { ...user, 'Content-Type': 'application/json' }, body: JSON.stringify({ code, classId: '7', recordingId }),
    })
    assert.equal((await enter('abcd-ef12-3456-7890')).status, 400)
    assert.equal((await enter('ffffffffffffffff', '9')).status, 400)
    const accepted = await enter('abcd-ef12-3456-7890', '9')
    assert.equal(accepted.status, 204)
    const cookie = accepted.headers.get('set-cookie')
    assert.match(cookie, /HttpOnly/)
    assert.ok(!cookie.includes('ABCDEF1234567890'))
    const pass = cookie.split(';')[0]
    assert.equal((await fetch(video, { headers: { cookie: pass } })).status, 401)
    const headers = { cookie: user.cookie + '; ' + pass }
    await fetch(video, { headers })
    await fetch(list + '/10/video', { headers })
    await fetch(video, { headers: { cookie: user.cookie + '; recording_access=' + accessId } })
    assert.deepEqual(grants, [['9', accessId], ['10', null], ['9', null]])
  })

  await t.test('access codes require a future expiry and each session needs an explicit INR price', async t => {
    t.mock.method(pool, 'query', () => { throw new Error('Invalid input should be rejected before querying') })
    const update = (url, body) => fetch(url, {
      method: 'PUT', headers: { cookie: cookie('admin'), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    for (const expiresAt of [undefined, '2020-01-01', 'not a date', '2099-01-02T15:10', '2099-02-30T15:10:00Z']) {
      assert.equal((await update(settings, { expiresAt })).status, 400)
    }
    for (const priceInr of [undefined, null, '', ' ', -1, 99, 100.5, 100000001]) {
      assert.equal((await update(course + '/sessions/9/price', { priceInr })).status, 400)
    }
  })

  await t.test('require purchase or an active free offer on each video range', async t => {
    let paid = false
    const privateDir = path.join(directory, '.class-recordings')
    await fs.mkdir(privateDir, { recursive: true })
    await fs.writeFile(path.join(privateDir, 'test.mp4'), '0123456789')
    t.mock.method(pool, 'query', async (sql, args) => {
      if (sql.includes('FROM user_accounts')) return { rows: [{ is_blocked: false, firebase_uid: 'linked-google-user' }] }
      assert.match(sql, /p.class_id = v.class_id/)
      assert.match(sql, /p.paid_at IS NOT NULL/)
      assert.match(sql, /p.recording_id = v.id/)
      assert.match(sql, /o.access_id = \$2::uuid AND o.expires_at > clock_timestamp/)
      assert.match(sql, /v\.price_inr = 0/)
      assert.match(sql, /v\.delete_at > clock_timestamp\(\)/)
      assert.deepEqual(args, ['12', null, '9'])
      return { rows: paid ? [{ file_name: 'test.mp4' }] : [] }
    })
    const seek = () => fetch(video, { headers: { ...user, Range: 'bytes=3-5' } })
    assert.equal((await seek()).status, 404)
    assert.equal((await fetch(video, { headers: { cookie: user.cookie + '; recording_access=j%3A%7B%7D' } })).status, 404)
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
