import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import jwt from 'jsonwebtoken'
import pg from 'pg'
import sharp from 'sharp'
import { captureRecordingPayment, confirmRecordingPayment } from './recordingPayments.js'
import { config } from './config.js'
import { initializeDatabase, pool } from './db.js'

test('unconfirmed, mismatched and unauthenticated recording payments do not grant access', async t => {
  const payment = { id: 'pay_1', order_id: 'order_1', status: 'captured', amount: 500, currency: 'INR' }
  const query = t.mock.method(pool, 'query', async (sql, args) => {
    if (sql.startsWith('UPDATE')) {
      assert.deepEqual(args, ['order_1', 'pay_1', 500, 'INR'])
      return { rowCount: 0 }
    }
    assert.deepEqual(args, ['order_1', '7'])
    return { rows: [{ order_id: 'order_1' }] }
  })
  assert.equal(await captureRecordingPayment(pool, { ...payment, status: 'authorized' }), false)
  assert.equal(await captureRecordingPayment(pool, { ...payment, amount_refunded: 500 }), false)
  assert.equal(query.mock.callCount(), 0)
  assert.equal(await captureRecordingPayment(pool, payment), false)
  await assert.rejects(confirmRecordingPayment('7', { orderId: 'order_1', paymentId: 'pay_1', signature: 'invalid' }), /signature/)
})

// Run with a disposable PostgreSQL test URL. No requests are sent to Razorpay.
const testUrl = process.env.RECORDINGS_TEST_DATABASE_URL
async function testDatabase(t) {
  const schema = 'test_recordings_' + randomUUID().replaceAll('-', '')
  const db = new pg.Pool({ connectionString: testUrl, options: '-c search_path=' + schema })
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
  })
  t.mock.method(pool, 'query', db.query.bind(db))
  t.mock.method(pool, 'connect', db.connect.bind(db))
  return db
}

test('upgrading keeps old deadlines and starts the seven-day rule only for new uploads', { skip: !testUrl }, async t => {
  const db = await testDatabase(t)
  await initializeDatabase()
  // Recreate the previous schema in this isolated test database.
  await db.query(`
    ALTER TABLE class_recordings DROP COLUMN delete_at;
    ALTER TABLE class_recordings DROP COLUMN cover_file_name;
    INSERT INTO upcoming_classes (title, file_name, original_name, file_size, recordings_delete_at)
      VALUES ('Scheduled', 'a', 'a', 1, NOW() + INTERVAL '2 days'), ('Unscheduled', 'b', 'b', 1, NULL);
    INSERT INTO class_recordings (class_id, file_name, created_at) VALUES
      (1, 'old.mp4', NOW() - INTERVAL '30 days'), (2, 'kept.mp4', NOW() - INTERVAL '30 days');
  `)
  await initializeDatabase()
  await db.query("INSERT INTO class_recordings (class_id, file_name) VALUES (1, 'new.mp4')")
  await initializeDatabase()
  const { rows } = await db.query(`
    SELECT v.file_name, v.cover_file_name, v.delete_at, c.recordings_delete_at,
           v.delete_at = v.created_at + INTERVAL '168 hours' AS automatic
    FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id ORDER BY v.id
  `)
  assert.equal(rows.length, 3)
  assert.ok(rows.every(v => v.cover_file_name === null))
  assert.ok(rows[0].delete_at)
  assert.deepEqual(rows[0].delete_at, rows[0].recordings_delete_at)
  assert.equal(rows[1].delete_at, null)
  assert.equal(rows[2].automatic, true)
})

test('code, order, purchase, recovery and expiry work together', { skip: !testUrl }, async t => {
  const db = await testDatabase(t)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'recording-payment-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  Object.assign(config, {
    uploadDirectory: directory, registrationPaymentDirectory: path.join(directory, 'proofs'),
    razorpayKeyId: 'test', razorpayKeySecret: 'test-checkout', razorpayWebhookSecret: 'test-webhook',
  })
  const { createApp } = await import('./app.js')
  await initializeDatabase()
  await initializeDatabase()
  await db.query(`
    INSERT INTO user_accounts (full_name, country, firebase_uid) VALUES ('One', 'IN', 'one-google'), ('Two', 'US', 'two-google');
    INSERT INTO upcoming_classes (title, file_name, original_name, file_size) VALUES ('Test', 'a', 'a', 1), ('Test', 'b', 'b', 1);
    INSERT INTO class_recordings (class_id, file_name, cover_file_name) VALUES (1,'demo.mp4','demo.webp'),(2,'other.mp4',NULL);
  `)
  await fs.mkdir(path.join(directory, '.class-recordings'))
  await fs.writeFile(path.join(directory, '.class-recordings', 'demo.mp4'), 'movie')
  await fs.writeFile(path.join(directory, '.class-recordings', 'demo.webp'), 'cover')
  const server = (await createApp()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const client = globalThis.fetch
  let count = 0
  let items = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api.frankfurter.dev/v2/rates?base=INR') {
      return Response.json([{ base: 'INR', quote: 'USD', rate: 1 / 18, date: new Date().toISOString() }])
    }
    if (url.endsWith('/payments')) return Response.json({ items })
    assert.equal(url, 'https://api.razorpay.com/v1/invoices')
    const { line_items, currency } = JSON.parse(options.body)
    const amount = line_items[0].amount
    return Response.json({ id: 'inv_' + ++count, order_id: 'order_' + count, status: 'issued', currency, amount, amount_due: amount })
  })
  function cookie(role, id) {
    return 'brahmam_' + role + '=' + jwt.sign({ id, role }, config.jwtSecret, {
      issuer: 'brahmam-foundation', audience: 'brahmam-' + role,
    })
  }
  const origin = 'http://127.0.0.1:' + server.address().port + '/api'
  const request = (url, cookie, body, method = body ? 'POST' : 'GET', headers = {}) =>
    client(origin + url, { method, headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const admin = cookie('admin', '1')
  const first = cookie('user', '1')
  const second = cookie('user', '2')
  const course = '/admin/class-recordings/classes/1'
  const library = '/class-recordings'
  const video = library + '/1/video'
  const cover = library + '/1/cover'
  const mediaDir = path.join(directory, '.class-recordings', 'demo.mp4.media')
  const hls = library + '/1/hls/'
  const manifest = hls + 'master.m3u8'
  const segment = hls + '360p-00000.ts'
  const original = video + '?original=1'
  const price = (id, priceInr) => request(course + '/sessions/' + id + '/price', admin, { priceInr }, 'PUT')
  async function offer(regenerate = false) {
    const response = await request(course + '/access', admin, {
      regenerate, expiresAt: new Date(Date.now() + 600000),
    }, 'PUT')
    assert.equal(response.status, 200)
    const { offer } = await response.json()
    assert.deepEqual(Object.keys(offer).sort(), ['category', 'code', 'expiresAt'])
    return offer.code
  }
  const enter = (code, classId = '1', recordingId = classId, who = first) =>
    request(library + '/access', who, { code, classId, recordingId })
  const granted = async (code, classId = '1', recordingId = classId, who = first) => {
    const response = await enter(code, classId, recordingId, who)
    assert.equal(response.status, 204)
    return response.headers.get('set-cookie').split(';')[0]
  }
  const catalog = async cookie => {
    const { classes } = await (await request(library + '/catalog', cookie)).json()
    assert.doesNotMatch(JSON.stringify(classes), /mp4|orderId|paymentId|code|access_id|accessId|price|amount|fee|currency|unlocked|authorized|returningBuyer|free/i)
    for (const course of classes) {
      assert.ok(!('deleteAt' in course))
      for (const session of course.sessions) {
        assert.deepEqual(Object.keys(session).sort(), ['configured', 'coverUrl', 'deleteAt', 'purchased', 'recordingId', 'recordingTitle'])
      }
    }
    return classes
  }
  const secondOffer = await request('/admin/class-recordings/classes/2/access', admin, {
    category: 'Meditation', expiresAt: new Date(Date.now() + 600000),
  }, 'PUT')
  const otherCode = (await secondOffer.json()).offer.code
  await db.query("UPDATE class_recordings SET title = 'Evening Practice' WHERE class_id = 2")
  // Older sessions inherited their price from the class. Migration must keep that price.
  await db.query('UPDATE recording_offers SET price_inr = 9000 WHERE class_id = 2')
  await initializeDatabase()
  assert.equal((await db.query('SELECT price_inr FROM class_recordings WHERE class_id = 2')).rows[0].price_inr, 9000)
  await t.test('a support grant is limited to one user and recording without issuing a payment', async () => {
    await db.query("UPDATE user_accounts SET email = 'one@example.com' WHERE id = 1")
    const search = '/admin/class-recordings/viewers'
    assert.equal((await request(search, first, { search: 'one' })).status, 401)
    for (const term of ['On', 'ONE@exa', 'by0001']) {
      const response = await request(search, admin, { search: term })
      assert.deepEqual((await response.json()).viewers, [{ id: '1', name: 'One', registrationCode: 'BY0001', email: 'one@example.com' }])
    }
    const grant = course + '/sessions/1/grant'
    const body = { email: ' One@Example.com ', userId: '1' }
    assert.equal((await request(grant, first, body, 'PUT')).status, 401)
    assert.equal((await request(grant, admin, { ...body, userId: '2' }, 'PUT')).status, 409)
    assert.equal((await request(course + '/sessions/2/grant', admin, body, 'PUT')).status, 404)
    const preview = await request(grant + '/preview', admin, body)
    assert.equal((await preview.json()).viewer.id, '1')
    assert.equal((await request(video, first)).status, 404)
    assert.equal((await (await request(grant, admin, body, 'PUT')).json()).alreadyAllowed, false)
    assert.equal((await (await request(grant, admin, body, 'PUT')).json()).alreadyAllowed, true)
    assert.equal((await request(video, first)).status, 200)
    assert.equal((await request(video, second)).status, 404)
    assert.equal((await request(library + '?classId=2&recordingId=2', first)).status, 403)
    assert.equal((await catalog(first)).find(c => c.classId === '1').sessions[0].purchased, true)
    assert.equal((await db.query('SELECT * FROM recording_orders')).rowCount, 0)
    await db.query("DELETE FROM recording_access_grants WHERE recording_id = 1 AND user_id = 1")
  })
  const free = await offer()
  assert.equal((await enter(free, '2')).status, 400)
  assert.equal((await catalog(first)).find(c => c.classId === '1').sessions[0].configured, false)
  assert.equal((await enter(free)).status, 400)
  assert.equal((await price('1', 0)).status, 200)
  const access = await granted(free)
  assert.equal((await request(video, first)).status, 404)
  assert.equal((await request(video, first + '; ' + access)).status, 200)
  assert.equal((await request(video, second + '; ' + access)).status, 404)
  assert.equal((await request(library + '/2/video', first + '; ' + access)).status, 404)
  await t.test('private HLS and Fast Start become available without interrupting original MP4 ranges', async () => {
    const member = first + '; ' + access
    const playback = async () => (await request(library + '?classId=1&recordingId=1', member)).json()
    const readRange = url => request(url, member, undefined, 'GET', { Range: 'bytes=1-3' })
    assert.equal(await (await readRange(video)).text(), 'ovi')
    const before = (await playback()).recordings[0]
    assert.equal(before.videoUrl, '/api' + original)
    assert.equal(before.hlsUrl, null)
    const renditions = path.join(mediaDir, 'hls')
    await fs.mkdir(renditions, { recursive: true })
    await fs.writeFile(path.join(mediaDir, 'faststart.mp4'), 'optimized')
    await fs.writeFile(path.join(renditions, '360p-00000.ts'), 'segment')
    await fs.writeFile(path.join(renditions, '360p.m3u8'), '#EXTM3U\n#EXTINF:4,\n360p-00000.ts\n#EXT-X-ENDLIST\n')
    await fs.writeFile(path.join(renditions, 'master.m3u8'), '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=500000\n360p.m3u8\n')
    const detail = await playback()
    assert.equal(detail.recordings[0].videoUrl, '/api' + video)
    assert.equal(detail.recordings[0].hlsUrl, '/api' + manifest)
    assert.doesNotMatch(JSON.stringify(detail), /file_name|fileName|demo\.mp4|\.class-recordings|faststart\.mp4/)
    for (const [url, contents] of [[video, 'pti'], [original, 'ovi']]) {
      const response = await readRange(url)
      assert.equal(response.status, 206)
      assert.equal(await response.text(), contents)
    }
    for (const [url, expected] of [[manifest, /360p\.m3u8/], [hls + '360p.m3u8', /360p-00000\.ts/], [segment, /^segment$/]]) {
      assert.equal((await request(url, '')).status, 401)
      assert.equal((await request(url, second + '; ' + access)).status, 404)
      const response = await request(url, member)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), url === segment ? /video\/mp2t/i : /mpegurl/i)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.match(await response.text(), expected)
    }
    await fs.writeFile(path.join(renditions, 'draft.txt'), 'private')
    for (const name of ['draft.txt', '..%2Ffaststart.mp4']) {
      assert.equal((await request(hls + name, member)).status, 404)
    }
  })
  await t.test('access survives a live IST extension and using another class code, but ends at expiry', async () => {
    const both = await granted(otherCode, '2', '2', first + '; ' + access)
    const headers = first + '; ' + both
    const otherDetail = library + '?classId=2&recordingId=2'
    assert.equal((await request(otherDetail, headers)).status, 200)
    assert.equal((await catalog(headers)).filter(c => c.available).length, 2)
    const changed = await request(course + '/access', admin, { expiresAt: '2099-01-01T00:00:00+05:30' }, 'PUT')
    const { offer: saved, serverNow } = await changed.json()
    assert.ok(Number.isFinite(serverNow))
    assert.equal(saved.expiresAt, '2098-12-31T18:30:00.000Z')
    const detail = library + '?classId=1&recordingId=1'
    const session = (await (await request(detail, headers)).json()).course
    assert.equal(session.purchased, false)
    assert.equal(session.playable, true)
    assert.equal(session.priceInr, 0)
    assert.equal(session.expiresAt, saved.expiresAt)
    assert.equal((await request(video, headers)).status, 200)
    await db.query('UPDATE recording_offers SET expires_at = clock_timestamp() WHERE class_id = 1')
    assert.equal((await request(video, headers)).status, 404)
    assert.equal((await request(segment, headers)).status, 404)
    assert.equal((await request(detail, headers)).status, 403)
    const expired = await catalog(headers)
    assert.deepEqual(expired.filter(c => c.available).map(c => c.classId), ['2'])
    assert.equal((await request(otherDetail, headers)).status, 200)
    assert.equal(await offer(), free)
    assert.equal((await request(video, headers)).status, 404)
    assert.equal((await enter(free)).status, 204)
  })
  assert.equal((await price('1', 9000)).status, 200)
  const code = await offer(true)
  assert.equal((await request(library + '/catalog', '')).status, 401)
  assert.equal((await request(library + '/access', '', { code, classId: '1' })).status, 401)
  const initialCatalog = await catalog(first)
  assert.equal(initialCatalog.length, 2)
  await t.test('a signed-in member can view a cover before checkout without gaining video access', async () => {
    const session = initialCatalog.find(c => c.classId === '1').sessions[0]
    assert.equal(session.coverUrl, '/api' + cover)
    assert.equal((await request(video, first)).status, 404)
    const listing = await (await request(course, admin)).json()
    assert.equal(listing.recordings[0].coverUrl, '/api/admin' + cover)
    for (const [url, who] of [[cover, first], ['/admin' + cover, admin]]) {
      const response = await request(url, who)
      assert.equal(response.status, 200)
      assert.match(response.headers.get('content-type'), /image\/webp/)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal(await response.text(), 'cover')
    }
    assert.equal(initialCatalog.find(c => c.classId === '2').sessions[0].coverUrl, null)
    assert.equal((await request(library + '/2/cover', first)).status, 404)
  })
  const other = initialCatalog.find(item => item.classId === '2')
  assert.equal(other.category, 'Meditation')
  assert.equal(other.sessions[0].recordingTitle, 'Evening Practice')
  assert.equal(other.sessions[0].configured, true)
  assert.equal(other.sessions[0].purchased, false)
  assert.equal((await request(library + '/access', first, { code })).status, 400)
  assert.equal((await request(library + '/access', first, { code, classId: '1' })).status, 400)
  assert.equal((await enter(code, '1', '2')).status, 400)
  assert.equal((await enter(otherCode, '1')).status, 400)
  const mismatch = await enter(code, '2')
  assert.equal(mismatch.status, 400)
  assert.equal(mismatch.headers.get('set-cookie'), null)
  assert.equal((await enter(free)).status, 400)
  assert.equal((await request(library, first + '; ' + access)).status, 403)
  const pass = await granted(code)
  const buyer = first + '; ' + pass
  assert.deepEqual(await catalog(buyer), initialCatalog)
  assert.equal((await request(library + '?classId=2', buyer)).status, 403)
  const otherOrder = { currency: 'INR', classId: '2', recordingId: '2', amount: 9000, deleteAt: other.sessions[0].deleteAt }
  assert.equal((await request(library + '/order', buyer, otherOrder)).status, 403)
  assert.equal(count, 0)
  assert.equal((await request(library, pass)).status, 401)
  assert.equal((await request(video, buyer)).status, 404)
  assert.equal((await request(original, buyer)).status, 404)
  assert.equal((await request(manifest, buyer)).status, 404)
  assert.equal((await request(segment, buyer)).status, 404)
  const detail = library + '?classId=1&recordingId=1'
  const { rows: [current] } = await db.query('SELECT access_id FROM recording_offers WHERE class_id = 1')
  for (const invalid of [first, second + '; ' + pass, buyer + 'x', first + '; recording_access=' + current.access_id]) {
    assert.equal((await request(detail, invalid)).status, 403)
  }
  const unlocked = await (await request(detail, buyer)).json()
  assert.equal(unlocked.course.coverUrl, '/api' + cover)
  assert.equal(unlocked.course.priceInr, 9000)
  assert.equal(unlocked.course.playable, false)
  assert.deepEqual(unlocked.recordings, [])
  assert.doesNotMatch(JSON.stringify(unlocked), /file_name|fileName|demo\.mp4|hlsUrl|videoUrl/)
  const deadlines = new Map(initialCatalog.flatMap(course => course.sessions.map(s => [s.recordingId, s.deleteAt])))
  assert.equal(unlocked.course.deleteAt, deadlines.get('1'))
  const checkout = (cookie, amount = 9000, recordingId = '1', deleteAt = deadlines.get(recordingId)) =>
    request(library + '/order', cookie, { currency: 'INR', classId: '1', recordingId, amount, deleteAt })
  assert.equal((await checkout(buyer, 9000, '2')).status, 403)
  assert.equal((await checkout(buyer, 9000, '')).status, 400)
  assert.equal((await checkout(first)).status, 403)
  assert.equal((await checkout(second + '; ' + pass)).status, 403)
  assert.equal((await checkout(buyer, 1)).status, 409)
  await t.test('checkout cannot return a gateway order if its code expired during creation', async () => {
    const original = globalThis.fetch
    const gateway = t.mock.method(globalThis, 'fetch', async (...args) => {
      const response = await original(...args)
      await db.query('UPDATE recording_offers SET expires_at = clock_timestamp() WHERE class_id = 1')
      return response
    })
    try {
      assert.equal((await checkout(buyer)).status, 403)
      assert.equal((await db.query('SELECT * FROM recording_orders')).rowCount, 0)
    } finally {
      gateway.mock.restore()
      count = 0
      await db.query("UPDATE recording_offers SET expires_at = NOW() + INTERVAL '10 minutes' WHERE class_id = 1")
    }
  })
  const orders = await Promise.all([checkout(buyer), checkout(buyer)])
  for (const result of orders) assert.equal((await result.json()).orderId, 'order_1')
  assert.equal(count, 1)
  const orderId = 'order_1'
  const confirm = (who, extra) => request(library + '/confirm', who, { orderId, ...extra })
  assert.equal((await confirm(second)).status, 404)
  const payment = { status: 'captured', id: 'pay_1', order_id: orderId, currency: 'INR', amount: 9000 }
  items = [{ ...payment, amount: 1 }]
  assert.equal((await confirm(first)).status, 409)
  items = [payment]
  const sign = (secret, input) => createHmac('sha256', secret).update(input).digest('hex')
  const result = await confirm(first, { paymentId: 'pay_1', signature: sign(config.razorpayKeySecret, 'order_1|pay_1') })
  assert.equal((await result.json()).paid, true)
  assert.deepEqual(await (await checkout(buyer)).json(), { paid: true, orderId })
  assert.equal((await request(library + '/2/video', buyer)).status, 404)
  assert.equal((await request(video, second + '; ' + pass)).status, 404)
  const usdOrder = { currency: 'USD', amount: 500, expectedAmount: 500, inrPaise: 9000, classId: '1', recordingId: '1',
    deleteAt: unlocked.course.deleteAt }
  const usBuyer = second + '; ' + await granted(code, '1', '1', second)
  const usCheckout = changes => request(library + '/order', usBuyer, { ...usdOrder, ...changes })
  assert.equal((await usCheckout({ currency: 'GBP', country: 'GB' })).status, 409)
  assert.equal((await usCheckout({ amount: 400, expectedAmount: 400 })).status, 409)
  assert.equal((await usCheckout({ inrPaise: 8000 })).status, 409)
  assert.equal(count, 1)
  const usd = await usCheckout()
  assert.equal((await usd.json()).orderId, 'order_2')
  await db.query("UPDATE recording_offers SET expires_at = NOW() - INTERVAL '1 second' WHERE class_id = 1")
  assert.equal((await enter(code)).status, 400)
  // The second buyer has only a pending order, which cannot replace the class code.
  assert.equal((await catalog(second)).find(item => item.classId === '1').sessions[0].purchased, false)
  assert.equal((await usCheckout()).status, 403)
  assert.equal((await request(video, first)).status, 200)
  assert.equal((await request(manifest, first)).status, 200)
  assert.equal((await request(segment, first)).status, 200)
  assert.equal((await request(segment, usBuyer)).status, 404)
  const afterExpiry = await catalog(buyer)
  assert.deepEqual(afterExpiry.filter(item => item.sessions[0].purchased).map(item => item.classId), ['1'])
  assert.equal(afterExpiry.find(item => item.classId === '1').available, false)
  assert.equal((await request(detail, first)).status, 200)
  assert.equal((await request(library + '?classId=2&recordingId=2', first)).status, 403)
  assert.equal((await request(library + '/order', first, otherOrder)).status, 403)
  assert.equal((await request(detail, second)).status, 403)
  const purchases = await (await request(library + '/purchases', first)).json()
  assert.equal(purchases.orders.length, 1)
  assert.equal(purchases.orders[0].paymentId, 'pay_1')
  assert.equal(purchases.orders[0].deleteAt, deadlines.get('1'))
  assert.equal((await request(library + '?purchase=order_1', second)).status, 403)
  assert.equal((await (await request(library + '?purchase=order_1', first)).json()).recordings.length, 1)
  const event = { event: 'order.paid', payload: {
    order: { entity: { id: 'order_2', status: 'paid', amount: 500, currency: 'USD' } },
    payment: { entity: { ...payment, id: 'pay_2', order_id: 'order_2', amount: 500, currency: 'USD' } },
  } }
  const webhook = () => request('/razorpay/webhook', '', event, 'POST', {
    'x-razorpay-signature': sign(config.razorpayWebhookSecret, JSON.stringify(event)),
  })
  assert.equal((await webhook()).status, 200)
  assert.equal((await webhook()).status, 200)
  assert.equal((await request(video, second)).status, 200)
  const report = await (await request(course, admin)).json()
  assert.equal(report.orders.filter(order => order.paidAt).length, 2)
  assert.equal(report.orders.find(order => order.currency === 'USD').feeAmount, 5)
  await db.query(`
    INSERT INTO class_recordings (class_id, title, file_name) VALUES (1, 'Session B', 'second.mp4');
    INSERT INTO user_accounts (full_name) VALUES ('Legacy');
    INSERT INTO recording_orders (order_id, class_id, user_id, amount, currency, payment_id, paid_at)
      VALUES ('order_old', 1, 3, 9000, 'INR', 'pay_old', NOW());
  `)
  await fs.writeFile(path.join(directory, '.class-recordings', 'second.mp4'), 'session')
  await initializeDatabase()
  await db.query("INSERT INTO class_recordings (class_id, file_name, price_inr) VALUES (1,'later.mp4',9000)")
  await initializeDatabase()
  const legacy = cookie('user', '3')
  const blocked = await request(library + '?purchase=order_old', legacy)
  assert.equal(blocked.status, 403)
  assert.equal((await blocked.json()).code, 'GOOGLE_REQUIRED')
  assert.equal((await request(video, legacy)).status, 403)
  assert.equal((await request(segment, legacy)).status, 403)
  await db.query("UPDATE user_accounts SET firebase_uid = 'legacy-google' WHERE id = 3")
  assert.equal((await request(segment, legacy)).status, 200)
  assert.deepEqual((await (await request(library + '?purchase=order_old', legacy)).json()).recordings.map(v => v.id).sort(), ['1', '3'])
  const b = library + '/3/video'
  assert.equal((await request(b, buyer)).status, 404)
  assert.equal((await request(b, legacy)).status, 200)
  const sessions = (await catalog(first)).find(c => c.classId === '1').sessions
  assert.equal(sessions.find(v => v.recordingId === '3').coverUrl, null)
  assert.equal(sessions.find(v => v.recordingId === '1').coverUrl, '/api' + cover)
  for (const session of sessions) deadlines.set(session.recordingId, session.deleteAt)
  assert.deepEqual(sessions.filter(v => v.purchased).map(v => v.recordingId), ['1'])
  assert.equal((await price('2', 500)).status, 404)
  assert.equal((await price('3', -1)).status, 400)
  const detailB = library + '?classId=1&recordingId=3'
  assert.equal((await price('3', 0)).status, 200)
  assert.equal((await request(detailB, first)).status, 403)
  assert.equal((await request(b, first)).status, 404)
  // Buying session 1 never grants access to session 3, including after a code renewal.
  const repriced = await price('3', 4000)
  assert.equal(repriced.status, 200)
  assert.equal((await repriced.json()).recording.deleteAt, deadlines.get('3'))
  assert.equal((await request(detailB, buyer)).status, 403)
  assert.equal((await checkout(buyer, 4000, '3')).status, 403)
  assert.equal(await offer(), code)
  const sessionOne = first + '; ' + await granted(code)
  const otherBuyer = first + '; ' + await granted(otherCode, '2')
  for (const who of [first, sessionOne, otherBuyer]) {
    assert.equal((await request(detailB, who)).status, 403)
    assert.equal((await checkout(who, 4000, '3')).status, 403)
  }
  const thirdBuyer = first + '; ' + await granted(code, '1', '3')
  const details = await (await request(detailB, thirdBuyer)).json()
  assert.equal(details.course.priceInr, 4000)
  assert.equal(details.course.deleteAt, deadlines.get('3'))
  assert.ok(!('priceUsd' in details.course))
  assert.deepEqual(details.recordings, [])
  assert.equal((await checkout(thirdBuyer, 9000, '3')).status, 409)
  const third = await (await checkout(thirdBuyer, 4000, '3')).json()
  assert.equal(third.orderId, 'order_3')
  assert.equal((await checkout(otherBuyer, 4000, '3')).status, 403)
  assert.equal((await (await checkout(thirdBuyer, 4000, '3')).json()).orderId, third.orderId)
  assert.equal((await request(b, thirdBuyer)).status, 404)
  assert.ok(await captureRecordingPayment(db, { ...payment, amount: 4000, order_id: third.orderId, id: 'pay_3' }))
  assert.equal((await request(b, first)).status, 200)
  assert.equal((await request(b, second)).status, 404)
  assert.deepEqual((await (await request(library + '?purchase=order_3', first)).json()).recordings.map(v => v.id), ['3'])
  assert.deepEqual((await (await request(library + '?purchase=order_1', first)).json()).recordings.map(v => v.id), ['1'])

  assert.equal(await offer(), code)
  const renewed = (await catalog(buyer)).find(item => item.classId === '1')
  assert.equal(renewed.available, true)
  assert.deepEqual(renewed.sessions.filter(v => v.purchased).map(v => v.recordingId).sort(), ['1', '3'])
  const sevenDays = 7 * 24 * 60 * 60 * 1000
  const future = new Date(Date.now() + 3600000).toISOString()
  if (process.env.RECORDINGS_TEST_VIDEO) {
    const form = new FormData()
    form.set('title', 'Uploaded')
    form.set('deleteAt', future)
    form.set('video', new Blob([await fs.readFile(process.env.RECORDINGS_TEST_VIDEO)], { type: 'video/mp4' }), 'sample.mp4')
    const uploadSession = () => client(origin + course, { method: 'POST', headers: { cookie: admin }, body: form })
    assert.equal((await uploadSession()).status, 400)
    form.set('priceInr', '12500')
    const png = await sharp({ create: { width: 160, height: 90, channels: 3, background: 'gold' } }).png().toBuffer()
    form.set('cover', new Blob([png], { type: 'image/png' }), 'cover.png')
    const upload = await uploadSession()
    assert.equal(upload.status, 201)
    const result = await upload.json()
    assert.ok(!('deleteAt' in result))
    assert.notEqual(result.recording.deleteAt, future)
    assert.equal(Date.parse(result.recording.deleteAt) - Date.parse(result.recording.createdAt), sevenDays)
    assert.equal(result.recording.priceInr, 12500)
    const coverPath = library + '/' + result.recording.id + '/cover'
    assert.equal(result.recording.coverUrl, '/api/admin' + coverPath)
    const card = (await catalog(first)).find(c => c.classId === '1').sessions.find(v => v.recordingId === result.recording.id)
    assert.equal(card.coverUrl, '/api' + coverPath)
    const thumbnail = await request(coverPath, first)
    assert.equal(thumbnail.status, 200)
    assert.equal((await sharp(Buffer.from(await thumbnail.arrayBuffer())).metadata()).format, 'webp')
    assert.ok(!('priceUsd' in result.recording))
  }
  const fourthBuyer = first + '; ' + await granted(code, '1', '4')
  assert.equal((await checkout(fourthBuyer, 9000, '4', future)).status, 409)
  await t.test('an admin can remove a mistaken upload immediately without affecting other sessions or receipts', async () => {
    const siblings = (await (await request(course, admin)).json()).recordings
    const { rows: [wrong] } = await db.query(`
      INSERT INTO class_recordings (class_id, title, file_name, cover_file_name, price_inr)
      VALUES (1, 'Mistaken upload', 'wrong.mp4', 'wrong.webp', 9000) RETURNING id, delete_at
    `)
    assert.ok(wrong.delete_at > new Date())
    const file = path.join(directory, '.class-recordings', 'wrong.mp4')
    const image = path.join(directory, '.class-recordings', 'wrong.webp')
    await fs.writeFile(file, 'wrong video')
    await fs.writeFile(image, 'wrong cover')
    await fs.mkdir(path.join(file + '.media', 'hls'), { recursive: true })
    await fs.writeFile(path.join(file + '.media', 'hls', '360p-00000.ts'), 'wrong segment')
    await db.query(`
      INSERT INTO recording_orders (order_id, class_id, recording_id, recording_title, user_id, amount, currency, payment_id, paid_at)
      VALUES ('order_wrong', 1, $1, 'Mistaken upload', 2, 9000, 'INR', 'pay_wrong', NOW())
    `, [wrong.id])
    const remove = who => request('/admin' + library + '/' + wrong.id, who, undefined, 'DELETE')
    const stream = library + '/' + wrong.id + '/video'
    assert.equal((await remove(second)).status, 401)
    assert.equal((await request(stream, second)).status, 200)
    assert.equal((await remove(admin)).status, 204)
    assert.equal((await remove(admin)).status, 404)
    assert.equal((await request(stream, second)).status, 404)
    assert.equal((await db.query('SELECT id FROM class_recordings WHERE id = $1', [wrong.id])).rowCount, 0)
    await assert.rejects(fs.stat(file), { code: 'ENOENT' })
    await assert.rejects(fs.stat(image), { code: 'ENOENT' })
    await assert.rejects(fs.stat(file + '.media'), { code: 'ENOENT' })
    assert.equal((await request(segment, second)).status, 200)
    assert.equal((await request(cover, second)).status, 200)
    const updated = await (await request(course, admin)).json()
    assert.deepEqual(updated.recordings, siblings)
    assert.equal((await request(video, second)).status, 200)
    const history = await (await request(library + '/purchases', second)).json()
    const receipt = history.orders.find(order => order.orderId === 'order_wrong')
    assert.equal(receipt.paymentId, 'pay_wrong')
    assert.equal(receipt.available, false)
  })
  const { cleanupExpiredRecordings } = await import('./recordingCleanup.js')
  await t.test('a disk error leaves a manual deletion queued for cleanup without restoring access', async t => {
    const { rows: [mistake] } = await db.query(`
      INSERT INTO class_recordings (class_id, file_name) VALUES (1, 'retry.mp4') RETURNING id
    `)
    const file = path.join(directory, '.class-recordings', 'retry.mp4')
    await fs.writeFile(file, 'retry')
    const warn = t.mock.method(console, 'error', () => {})
    const disk = t.mock.method(fs, 'rm', async () => { throw new Error('Temporary disk error') }, { times: 1 })
    const endpoint = '/admin' + library + '/' + mistake.id
    assert.equal((await request(endpoint, admin, undefined, 'DELETE')).status, 204)
    disk.mock.restore()
    assert.equal(warn.mock.callCount(), 1)
    assert.equal((await request(endpoint + '/video', admin)).status, 404)
    assert.equal((await db.query("SELECT file_name FROM recording_file_deletions WHERE file_name = 'retry.mp4'")).rowCount, 1)
    await cleanupExpiredRecordings()
    await assert.rejects(fs.stat(file), { code: 'ENOENT' })
    assert.equal((await db.query('SELECT * FROM recording_file_deletions')).rowCount, 0)
  })
  await t.test('each recording expires 168 hours after upload while later sessions and receipts survive', async () => {
    const listing = await (await request(course, admin)).json()
    assert.ok(!('deleteAt' in listing))
    for (const recording of listing.recordings) {
      assert.equal(Date.parse(recording.deleteAt) - Date.parse(recording.createdAt), sevenDays)
      if (deadlines.has(recording.id)) assert.equal(recording.deleteAt, deadlines.get(recording.id))
    }
    await cleanupExpiredRecordings()
    assert.equal((await request(video, first)).status, 200)
    assert.equal((await request('/admin' + video, admin)).status, 200)

    // Access must end at the deadline even before the cleanup worker next runs.
    await db.query('UPDATE class_recordings SET delete_at = NOW() WHERE id = 1')
    assert.equal((await request(cover, first)).status, 404)
    assert.equal((await request('/admin' + cover, admin)).status, 404)
    assert.equal((await request(video, first)).status, 404)
    assert.equal((await request('/admin' + video, admin)).status, 404)
    for (const url of [original, manifest, segment]) assert.equal((await request(url, first)).status, 404)
    assert.equal((await request(detail, first)).status, 403)
    assert.equal((await enter(code)).status, 400)
    assert.equal((await checkout(sessionOne)).status, 403)
    assert.equal((await price('1', 100)).status, 404)
    const visible = (await catalog(first)).find(c => c.classId === '1').sessions
    assert.deepEqual(visible.filter(s => s.purchased).map(s => s.recordingId), ['3'])
    assert.equal((await (await request(course, admin)).json()).recordings.some(v => v.id === '1'), false)
    const remaining = (await (await request(library + '?purchase=order_old', legacy)).json()).recordings
    assert.deepEqual(remaining.map(v => [v.id, v.deleteAt]), [['3', deadlines.get('3')]])
    assert.equal((await (await request(library + '/purchases', legacy)).json()).orders[0].available, true)

    await cleanupExpiredRecordings()
    assert.equal((await db.query('SELECT id FROM class_recordings WHERE id = 1')).rowCount, 0)
    assert.equal((await db.query('SELECT * FROM recording_file_deletions')).rowCount, 0)
    assert.equal((await request(b, first)).status, 200)
    assert.equal((await request('/admin' + b, admin)).status, 200)
    const files = await fs.readdir(path.join(directory, '.class-recordings'))
    assert.ok(!files.includes('demo.mp4'))
    assert.ok(!files.includes('demo.mp4.media'))
    assert.ok(!files.includes('demo.webp'))
    assert.ok(files.includes('second.mp4'))
    const history = (await (await request(library + '/purchases', first)).json()).orders
    assert.deepEqual(history.filter(o => o.available).map(o => o.recordingId), ['3'])
    assert.equal(history.find(o => o.recordingId === '1').paymentId, 'pay_1')
  })
  await db.query('UPDATE class_recordings SET delete_at = NOW() WHERE class_id = 1')
  assert.equal((await request(b, legacy)).status, 404)
  assert.equal((await checkout(fourthBuyer, 9000, '4')).status, 403)
  assert.equal((await enter(code)).status, 400)
  assert.deepEqual((await catalog(first)).map(c => c.classId), ['2'])
  await cleanupExpiredRecordings()
  await cleanupExpiredRecordings()
  assert.deepEqual(await fs.readdir(path.join(directory, '.class-recordings')), [])
  const cleared = await (await request(course, admin)).json()
  assert.equal(cleared.recordings.length, 0)
  assert.equal(cleared.orders.find(order => order.orderId === third.orderId).recordingTitle, 'Session B')
  const receipts = (await (await request(library + '/purchases', first)).json()).orders
  assert.equal(receipts.length, 2)
  assert.ok(receipts.every(order => order.paidAt && !order.available))
  await db.query("INSERT INTO class_recordings (class_id, file_name) VALUES (1,'new.mp4')")
  await cleanupExpiredRecordings()
  assert.equal((await catalog(legacy)).find(c => c.classId === '1').sessions[0].purchased, false)
})

test('the background worker optimizes existing active uploads once and retains the original and deadline',
  { skip: !testUrl || !process.env.RECORDINGS_TEST_VIDEO }, async t => {
    const { mediaDirectory, preparePendingRecordings } = await import('./recordingMedia.js')
    const db = await testDatabase(t)
    await initializeDatabase()
    const previous = config.uploadDirectory
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'recording-worker-'))
    t.after(async () => {
      config.uploadDirectory = previous
      await fs.rm(root, { recursive: true, force: true })
    })
    config.uploadDirectory = root
    const folder = path.join(root, '.class-recordings')
    await fs.mkdir(folder)
    const source = path.join(folder, 'active.mp4')
    await fs.copyFile(process.env.RECORDINGS_TEST_VIDEO, source)
    await fs.copyFile(source, path.join(folder, 'expired.mp4'))
    await db.query("INSERT INTO upcoming_classes (title, file_name, original_name, file_size) VALUES ('Test', 'a', 'a', 1)")
    await db.query(`INSERT INTO class_recordings (class_id, file_name, delete_at) VALUES
      (1, 'low-space.mp4', NOW() + INTERVAL '1 day'), (1, 'expired.mp4', NOW() - INTERVAL '1 day')`)
    await fs.copyFile(source, path.join(folder, 'low-space.mp4'))
    const { signal } = new AbortController()
    // Make the disk threshold deterministic on CI and developer machines.
    let freeGiB = 2
    t.mock.method(fs, 'statfs', async () => ({ bavail: freeGiB * 1024 * 1024, bsize: 1024 }))
    await preparePendingRecordings(signal)
    await assert.rejects(fs.stat(mediaDirectory('low-space.mp4')), { code: 'ENOENT' })
    freeGiB = 10
    await db.query("INSERT INTO class_recordings (class_id, file_name) VALUES (1, 'active.mp4')")
    const snapshot = () => db.query('SELECT id, file_name, delete_at FROM class_recordings ORDER BY id')
    const before = await snapshot()
    await preparePendingRecordings(signal)
    const dir = mediaDirectory('active.mp4')
    const fast = await fs.readFile(path.join(dir, 'faststart.mp4'))
    assert.ok(fast.indexOf('moov') >= 0 && fast.indexOf('moov') < fast.indexOf('mdat'))
    const master = path.join(dir, 'hls', 'master.m3u8')
    const content = await fs.readFile(master, 'utf8')
    assert.match(content, /^#EXTM3U/)
    const variants = content.split(/\r?\n/).filter(line => line && !line.startsWith('#'))
    assert.ok(variants.length > 0)
    for (const name of variants) {
      assert.match(name, /^\d+p\.m3u8$/)
      const playlist = await fs.readFile(path.join(dir, 'hls', name), 'utf8')
      assert.match(playlist, /#EXT-X-ENDLIST/)
      assert.match(playlist, /^\d+p-00000\.ts$/m)
    }
    const created = (await fs.stat(master)).mtimeMs
    await preparePendingRecordings(signal)
    assert.equal((await fs.stat(master)).mtimeMs, created)
    assert.deepEqual((await snapshot()).rows, before.rows)
    assert.deepEqual(await fs.readFile(source), await fs.readFile(process.env.RECORDINGS_TEST_VIDEO))
    await assert.rejects(fs.stat(mediaDirectory('expired.mp4')), { code: 'ENOENT' })
  })
