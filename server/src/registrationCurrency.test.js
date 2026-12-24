import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import pg from 'pg'
import jwt from 'jsonwebtoken'
import sharp from 'sharp'
import { config } from './config.js'
import { pool, initializeDatabase } from './db.js'
import { priceRegistration, registrationQuote } from './registrationCurrency.js'
import { registrationAmount } from './registrationAmount.js'

function rates() {
  const day = new Date().toISOString().slice(0, 10)
  return Response.json([
    ...Object.entries({ USD: 0.012, MYR: 0.05, GBP: 0.009, JPY: 1.6789, KWD: 0.00348, ARS: 15 })
      .map(([quote, rate]) => ({ base: 'INR', quote, rate, date: day })),
    { base: 'INR', quote: 'EUR', rate: 5, date: '2020-01-01' },
    { base: 'INR', quote: 'CAD', rate: -1, date: day },
  ])
}

test('derive registration charges from INR and country, including nonstandard subunits', async t => {
  const feed = t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, 'https://api.frankfurter.dev/v2/rates?base=INR')
    return rates()
  })
  assert.equal((await priceRegistration([999], 'IN', {})).amountPaise, 99900)
  assert.equal((await priceRegistration([999], 'GB', { currency: 'INR' })).amountPaise, 99900)
  assert.equal(feed.mock.callCount(), 0)
  const [uk, japan, kuwait] = await Promise.all(['GB', 'JP', 'KW'].map(registrationQuote))
  assert.equal(feed.mock.callCount(), 1)
  assert.equal(registrationAmount(100000, uk).amount, 900)
  assert.equal(registrationAmount(45000, { ...uk, rate: 0.0113 }).amount, 509)
  assert.equal(registrationAmount(50000, { ...uk, rate: 0.00985 }).amount, 493)
  assert.equal(registrationAmount(100000, japan).amount, 1679)
  assert.equal(registrationAmount(100000, kuwait).amount, 3480)
  assert.equal(registrationAmount(100, uk).payable, false)
  assert.equal(registrationAmount(100000, await registrationQuote('AR')).payable, false)
  for (const code of ['FR', 'CA', 'SG']) assert.equal((await registrationQuote(code)).rate, null)
  const body = { currency: 'USD', expectedAmount: 1199, inrPaise: 99900 }
  const total = await priceRegistration([499, 500], 'US', body)
  assert.equal(total.feeAmount, 11.99)
  assert.deepEqual(total.itemAmounts, [5.99, 6])
  for (const different of [{ expectedAmount: 100 }, { inrPaise: 50 }, { currency: 'GBP' }, { expectedAmount: undefined }]) {
    await assert.rejects(priceRegistration([999], 'US', { ...body, ...different }), { statusCode: 409 })
  }
  await assert.rejects(priceRegistration([999], 'IN', body), { statusCode: 409 })
  await assert.rejects(priceRegistration([1000], 'US', body), { statusCode: 409 })
  await assert.rejects(priceRegistration([999], 'AR', { currency: 'ARS', expectedAmount: 1498500, inrPaise: 99900 }), { statusCode: 409 })
})

// Isolated schema and mock gateway. Exercise both admin uploads and payment webhooks.
const testUrl = process.env.REGISTRATION_TEST_DATABASE_URL
test('admin INR prices convert to the registered country and persist on both receipts', { skip: !testUrl }, async t => {
  const schema = 'test_currency_' + randomUUID().replaceAll('-', '')
  const db = new pg.Pool({ connectionString: testUrl, options: '-c search_path=' + schema })
  await db.query('CREATE SCHEMA ' + schema)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'registration-currency-'))
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
    await fs.rm(directory, { recursive: true, force: true })
  })
  t.mock.method(pool, 'query', db.query.bind(db))
  t.mock.method(pool, 'connect', db.connect.bind(db))
  Object.assign(config, {
    uploadDirectory: directory, registrationPaymentDirectory: path.join(directory, 'proofs'), whatsappCloudAccessToken: '',
    razorpayKeyId: 'test', razorpayKeySecret: 'test-checkout', razorpayWebhookSecret: 'test-webhook',
  })
  const { createApp } = await import('./app.js')
  await initializeDatabase()
  await initializeDatabase()
  await db.query("INSERT INTO user_accounts (full_name, email, phone) VALUES ('Test', 'test@example.com', '60123456789')")
  const server = (await createApp()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + server.address().port + '/api'
  const client = globalThis.fetch
  let orders = 0
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('https://api.frankfurter.dev/')) return rates()
    assert.equal(url, 'https://api.razorpay.com/v1/orders')
    return Response.json({ ...JSON.parse(options.body), id: 'order_' + ++orders })
  })
  const cookie = role => 'brahmam_' + role + '=' + jwt.sign({ role, id: '1' }, config.jwtSecret, {
    issuer: 'brahmam-foundation', audience: 'brahmam-' + role,
  })
  const post = (url, body, headers = {}) => client(origin + url, { method: 'POST', body: JSON.stringify(body),
    headers: { 'Content-Type': 'application/json', cookie: cookie('user'), ...headers } })
  const image = await sharp({ create: { width: 12, height: 12, channels: 3, background: 'white' } }).png().toBuffer()
  async function upload(route, key) {
    const data = new FormData()
    data.set('image', new Blob([image], { type: 'image/png' }), 'poster.png')
    data.set('translations', JSON.stringify({ en: { title: 'Demo' }, ta: { title: 'வகுப்பு' } }))
    data.set('feeAmount', '900')
    data.set('feeUsd', '9999')
    data.set('nonRefundable', 'true')
    data.set('isPublished', 'true')
    const headers = { cookie: cookie('admin') }
    const response = await client(origin + '/admin/' + route, { method: 'POST', headers, body: data })
    assert.equal(response.status, 201)
    const item = (await response.json())[key]
    assert.equal(item.feeUsd, undefined)
    data.delete('image')
    data.set('feeAmount', '1000')
    const updated = await client(origin + '/admin/' + route + '/' + item.id, { method: 'PUT', headers, body: data })
    assert.equal(updated.status, 200)
    assert.equal((await updated.json())[key].feeAmount, 1000)
    return item.id
  }
  const classId = await upload('upcoming-classes', 'upcomingClass')
  const programId = await upload('deeksha-programs', 'program')
  const base = { consent: true, inrPaise: 100000, country: 'MY', currency: 'MYR', city: 'Kuala Lumpur' }
  const quote = await (await client(origin + '/registration-currency?country=MY')).json()
  assert.equal(quote.currency, 'MYR')
  const endpoint = '/registrations/payment-order'
  assert.equal((await post(endpoint, { ...base, classId, expectedAmount: 500 })).status, 409)
  assert.equal(orders, 0)
  const registration = await post(endpoint, { ...base, classId, expectedAmount: 5000 })
  const deeksha = await post('/deeksha-submissions/payment-order', {
    ...base, programIds: [programId], city: 'London', country: 'GB', currency: 'GBP', expectedAmount: 900,
  })
  for (const [response, currency, amount] of [[registration, 'MYR', 5000], [deeksha, 'GBP', 900]]) {
    assert.equal(response.status, 201)
    const order = await response.json()
    assert.equal(order.amount, amount)
    assert.equal(order.currency, currency)
    const event = { event: 'order.paid', payload: {
      order: { entity: { id: order.orderId, status: 'paid', amount, currency } },
      payment: { entity: { id: 'pay_' + currency, status: 'captured', order_id: order.orderId, amount, currency } },
    } }
    const signature = createHmac('sha256', config.razorpayWebhookSecret).update(JSON.stringify(event)).digest('hex')
    assert.equal((await post('/razorpay/webhook', event, { 'x-razorpay-signature': signature })).status, 200)
  }
  const { rows } = await db.query(`SELECT fee_amount, currency FROM class_registrations
    UNION ALL SELECT fee_amount, currency FROM deeksha_submissions ORDER BY currency`)
  assert.deepEqual(rows, [{ fee_amount: '9.00', currency: 'GBP' }, { fee_amount: '50.00', currency: 'MYR' }])

  await t.test('registration date filters use Indian midnight for overseas customers', async () => {
    const path = origin + '/admin/registrations?dateFrom=2026-12-25&dateTo=2026-12-25'
    for (const [instant, count] of [
      ['2026-12-24T18:29:59Z', 0], ['2026-12-24T18:30:00Z', 1],
      ['2026-12-25T18:29:59Z', 1], ['2026-12-25T18:30:00Z', 0],
    ]) {
      await db.query("UPDATE class_registrations SET created_at = $1 WHERE currency = 'MYR'", [instant])
      const result = await client(path, { headers: { cookie: cookie('admin') } })
      assert.equal(result.status, 200)
      const { registrations, total } = await result.json()
      assert.equal(total, count, instant)
      assert.equal(registrations.length, count, instant)
    }
  })
})
