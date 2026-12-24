import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import jwt from 'jsonwebtoken'
import pg from 'pg'
import { captureRecordingPayment, confirmRecordingPayment } from './recordingPayments.js'
import { config } from './config.js'
import { pool } from './db.js'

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
test('code, order, purchase, recovery and expiry work together', { skip: !testUrl }, async t => {
  const schema = 'test_recordings_' + randomUUID().replaceAll('-', '')
  const db = new pg.Pool({ connectionString: testUrl, options: '-c search_path=' + schema })
  await db.query('CREATE SCHEMA ' + schema)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'recording-payment-'))
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
    await fs.rm(directory, { recursive: true, force: true })
  })
  t.mock.method(pool, 'query', db.query.bind(db))
  t.mock.method(pool, 'connect', db.connect.bind(db))
  Object.assign(config, {
    uploadDirectory: directory, registrationPaymentDirectory: path.join(directory, 'proofs'),
    razorpayKeyId: 'test', razorpayKeySecret: 'test-checkout', razorpayWebhookSecret: 'test-webhook',
  })
  const { initializeDatabase } = await import('./db.js')
  const { createApp } = await import('./app.js')
  await initializeDatabase()
  await initializeDatabase()
  await db.query(`
    INSERT INTO user_accounts (full_name) VALUES ('One'), ('Two');
    INSERT INTO upcoming_classes (title, file_name, original_name, file_size) VALUES ('Test', 'a', 'a', 1), ('Test', 'b', 'b', 1);
    INSERT INTO class_recordings (class_id, file_name) VALUES (1,'demo.mp4'),(2,'other.mp4');
  `)
  await fs.mkdir(path.join(directory, '.class-recordings'))
  await fs.writeFile(path.join(directory, '.class-recordings', 'demo.mp4'), 'movie')
  const server = (await createApp()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const client = globalThis.fetch
  let count = 0
  let items = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith('https://api.razorpay.com/v1/orders'))
    if (url.endsWith('/payments')) return Response.json({ items })
    return Response.json({ ...JSON.parse(options.body), id: 'order_' + ++count })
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
  async function offer(priceInr, regenerate = false) {
    const response = await request(course + '/access', admin, {
      priceInr, priceUsd: priceInr ? 500 : null, regenerate, expiresAt: new Date(Date.now() + 600000),
    }, 'PUT')
    assert.equal(response.status, 200)
    return (await response.json()).offer.code
  }
  const enter = (code, classId = '1') => request(library + '/access', '', { code, classId })
  const catalog = async cookie => (await (await request(library + '/catalog', cookie)).json()).classes
  const secondOffer = await request('/admin/class-recordings/classes/2/access', admin, {
    category: 'Meditation', priceInr: 9000, priceUsd: 500, expiresAt: new Date(Date.now() + 600000),
  }, 'PUT')
  const otherCode = (await secondOffer.json()).offer.code
  await db.query("UPDATE class_recordings SET title = 'Evening Practice' WHERE class_id = 2")
  const free = await offer(0)
  assert.equal((await enter(free, '2')).status, 400)
  const access = (await enter(free)).headers.get('set-cookie').split(';')[0]
  assert.equal((await request(video, first)).status, 404)
  assert.equal((await request(video, first + '; ' + access)).status, 200)
  assert.equal((await request(library + '/2/video', first + '; ' + access)).status, 404)
  const code = await offer(9000, true)
  const guest = await catalog('')
  assert.equal(guest.length, 2)
  const other = guest.find(item => item.classId === '2')
  assert.equal(other.category, 'Meditation')
  assert.deepEqual(other.titles, ['Evening Practice'])
  assert.equal(other.priceInr, 9000)
  assert.equal(other.purchased, false)
  assert.doesNotMatch(JSON.stringify(guest), /mp4|orderId|paymentId|code|access_id|accessId/i)
  assert.equal((await request(library + '/access', '', { code })).status, 400)
  assert.equal((await enter(otherCode, '1')).status, 400)
  const mismatch = await enter(code, '2')
  assert.equal(mismatch.status, 400)
  assert.equal(mismatch.headers.get('set-cookie'), null)
  assert.equal((await enter(free)).status, 400)
  assert.equal((await request(library, first + '; ' + access)).status, 403)
  const pass = (await enter(code)).headers.get('set-cookie').split(';')[0]
  const buyer = first + '; ' + pass
  assert.equal((await request(library + '?classId=2', buyer)).status, 403)
  assert.equal((await request(library + '/order', buyer, { currency: 'INR', classId: '2', amount: 9000 })).status, 403)
  assert.equal(count, 0)
  assert.equal((await request(library, pass)).status, 401)
  assert.equal((await request(video, buyer)).status, 404)
  assert.deepEqual((await (await request(library, buyer)).json()).recordings, [])
  const checkout = (cookie, amount = 9000) => request(library + '/order', cookie, { currency: 'INR', classId: '1', amount })
  assert.equal((await checkout(first)).status, 403)
  assert.equal((await checkout(buyer, 1)).status, 409)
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
  assert.equal((await (await checkout(buyer)).json()).paid, true)
  assert.equal((await request(library + '/2/video', buyer)).status, 404)
  assert.equal((await request(video, second + '; ' + pass)).status, 404)
  const usd = await request(library + '/order', second + '; ' + pass, { currency: 'USD', amount: 500, classId: '1' })
  assert.equal((await usd.json()).orderId, 'order_2')
  await db.query("UPDATE recording_offers SET expires_at = NOW() - INTERVAL '1 second'")
  assert.equal((await enter(code)).status, 400)
  assert.equal((await checkout(second + '; ' + pass)).status, 403)
  assert.equal((await request(video, first)).status, 200)
  const afterExpiry = await catalog(first)
  assert.deepEqual(afterExpiry.filter(item => item.purchased).map(item => item.classId), ['1'])
  assert.ok(afterExpiry.every(item => !item.available))
  assert.equal((await request(library + '?classId=1', first)).status, 200)
  assert.equal((await request(library + '?classId=2', first)).status, 403)
  assert.equal((await request(library + '?classId=1', second)).status, 403)
  const purchases = await (await request(library + '/purchases', first)).json()
  assert.equal(purchases.orders.length, 1)
  assert.equal(purchases.orders[0].paymentId, 'pay_1')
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
})
