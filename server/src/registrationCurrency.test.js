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
import { guestContact, isGuestOrder, ownsPayment } from './guestRegistration.js'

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

test('guest registration normalizes WhatsApp contact and keeps account payments separate', () => {
  const body = { guest: true, city: ' Chennai ', country: 'in', phone: '98765 43210', razorpayOrderId: 'order_1' }
  const guestOrder = { user_id: null, razorpay_order_id: 'order_1' }
  const accountOrder = { ...guestOrder, user_id: '1' }
  const user = { id: '1' }
  assert.deepEqual(guestContact(body), { fullName: 'Guest', email: '', city: 'Chennai', country: 'IN', phone: '+919876543210' })
  for (const fields of [{ city: ' ' }, { country: 'ZZ' }, { phone: 'invalid' }]) {
    assert.throws(() => guestContact({ ...body, ...fields }), { statusCode: 400 })
  }
  assert.equal(isGuestOrder({ body }), true)
  assert.throws(() => isGuestOrder({ body, user }), { statusCode: 409 })
  assert.equal(ownsPayment({ body }, guestOrder), true)
  assert.equal(ownsPayment({ body: { guest: true } }, guestOrder), false)
  assert.equal(ownsPayment({ body, user }, guestOrder), false)
  assert.equal(ownsPayment({ body }, accountOrder), false)
  assert.equal(ownsPayment({ body: {}, user }, accountOrder), true)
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
  const orders = new Map()
  let gatewayStatus = 'paid'
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url.startsWith('https://api.frankfurter.dev/')) return rates()
    const endpoint = 'https://api.razorpay.com/v1/orders'
    if (url.startsWith(endpoint + '/')) {
      const [id, resource] = url.slice(endpoint.length + 1).split('/')
      const order = orders.get(id)
      assert.ok(order, 'Unknown mocked Razorpay order')
      if (resource === 'payments') return Response.json({ items: order.payments || [] })
      return Response.json({ status: gatewayStatus, ...order })
    }
    assert.equal(url, 'https://api.razorpay.com/v1/invoices')
    const body = JSON.parse(options.body)
    assert.equal(body.type, 'invoice')
    assert.equal(body.sms_notify + body.email_notify, 0)
    assert.ok(body.customer.name)
    const amount = body.line_items.reduce((total, item) => total + item.amount * item.quantity, 0)
    const order = { amount, currency: body.currency, id: 'order_' + (orders.size + 1) }
    orders.set(order.id, order)
    return Response.json({ id: 'inv_' + orders.size, order_id: order.id, amount, amount_due: amount, currency: order.currency, status: 'issued' })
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
  assert.equal(orders.size, 0)
  const registration = await post(endpoint, { ...base, classId, expectedAmount: 5000 })
  const deeksha = await post('/deeksha-submissions/payment-order', {
    ...base, programIds: [programId], city: 'London', country: 'GB', currency: 'GBP', expectedAmount: 900,
  })
  for (const [response, currency, amount] of [[registration, 'MYR', 5000], [deeksha, 'GBP', 900]]) {
    assert.equal(response.status, 201)
    const order = await response.json()
    assert.equal(order.amount, amount)
    assert.equal(order.currency, currency)
    await paidWebhook(order, 'pay_' + currency)
  }
  async function paidWebhook({ orderId, amount, currency }, paymentId) {
    const event = { event: 'order.paid', payload: {
      order: { entity: { id: orderId, status: 'paid', amount, currency } },
      payment: { entity: { id: paymentId, status: 'captured', order_id: orderId, amount, currency } },
    } }
    const signature = createHmac('sha256', config.razorpayWebhookSecret).update(JSON.stringify(event)).digest('hex')
    assert.equal((await post('/razorpay/webhook', event, { 'x-razorpay-signature': signature })).status, 200)
  }
  const { rows } = await db.query(`SELECT fee_amount, currency FROM class_registrations
    UNION ALL SELECT fee_amount, currency FROM deeksha_submissions ORDER BY currency`)
  assert.deepEqual(rows, [{ fee_amount: '9.00', currency: 'GBP' }, { fee_amount: '50.00', currency: 'MYR' }])

  await t.test('paid previews use the original invoice and require ownership', async () => {
    const url = origin + '/account/invoices'
    assert.equal((await client(url)).status, 401)
    const mine = await (await client(url, { headers: { cookie: cookie('user') } })).json()
    assert.deepEqual(mine.map(row => row.invoice_id).sort(), ['inv_1', 'inv_2'])
    assert.ok(mine.every(row => row.status === 'VERIFIED' && row.razorpay_payment_id))
    for (const invoice of mine) {
      assert.equal(invoice.registrationCode, 'BY0001')
      assert.equal(invoice.billing_phone, '+60123456789')
      assert.equal(invoice.billing_email, 'test@example.com')
    }
    assert.equal(orders.size, 2)
    await db.query("INSERT INTO user_accounts(full_name) VALUES ('Other')")
    const other = 'brahmam_user=' + jwt.sign({ id: '2' }, config.jwtSecret, {
      issuer: 'brahmam-foundation', audience: 'brahmam-user',
    })
    assert.deepEqual(await (await client(url + '?userId=1', { headers: { cookie: other } })).json(), [])
    await db.query('DELETE FROM user_accounts WHERE id=2')
  })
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

  const visitor = { cookie: '', 'X-Forwarded-For': '192.0.2.1' }
  const guest = { ...base, guest: true, expectedAmount: 5000, phone: '+60123456780' }
  for (const [resource, selection, reference] of [
    ['registrations', { classId }, 'pendingRegistrationId'],
    ['deeksha-submissions', { programIds: [programId] }, 'pendingDeekshaId'],
  ]) {
    await t.test(resource + ' guest checkout requires fresh contact details and consent', async () => {
      const before = orders.size
      const invalid = [{ city: '  ' }, { country: '' }, { phone: '' }, { phone: '123' }, { consent: false }]
      for (const fields of invalid) {
        const response = await post('/' + resource + '/payment-order', { ...guest, ...selection, ...fields }, {
          cookie: '', 'X-Forwarded-For': '192.0.2.2',
        })
        assert.equal(response.status, 400, JSON.stringify(fields))
      }
      assert.equal(orders.size, before)
    })

    await t.test(resource + ' guest payments require a matching order and a signed-out caller', async () => {
      const route = '/' + resource + '/payment-'
      const body = { ...guest, ...selection }
      const response = await post(route + 'order', body, visitor)
      assert.equal(response.status, 201)
      const order = await response.json()
      assert.equal(order.prefill.contact, guest.phone)
      assert.equal(order.currency, 'MYR')
      assert.equal(order.amount, guest.expectedAmount)
      const status = { guest: true, [reference]: order[reference], razorpayOrderId: order.orderId }
      const paymentId = 'pay_' + order.orderId.slice(6)
      const proof = {
        ...status,
        razorpayPaymentId: paymentId,
        razorpaySignature: createHmac('sha256', config.razorpayKeySecret).update(order.orderId + '|' + paymentId).digest('hex'),
      }
      assert.equal((await post(route + 'status', { ...status, razorpayOrderId: 'order_wrong' }, visitor)).status, 404)
      assert.equal((await post(route + 'status', status)).status, 404)
      assert.equal((await post(route + 'verify', proof)).status, 403)
      assert.equal((await post(route + 'verify', { ...proof, razorpaySignature: '0'.repeat(64) }, visitor)).status, 400)
      assert.equal((await post(route + 'verify', proof, visitor)).status, 201)
      await paidWebhook(order, paymentId)
      const result = await post(route + 'status', status, visitor)
      assert.equal(result.status, 200)
      assert.equal((await result.json()).status, 'VERIFIED')
      assert.equal((await post(route + 'order', body, visitor)).status, 409)

      const other = await post(route + 'order', { ...body, phone: '+60123456781' }, visitor)
      assert.equal(other.status, 201)
      await paidWebhook(await other.json(), 'pay_guest' + orders.size)
    })
  }

  await t.test('guest receipts stay outside registered purchases and do not create accounts', async () => {
    const { rows } = await db.query(`SELECT full_name, email, phone, city, country FROM class_registrations WHERE user_id IS NULL
      UNION ALL SELECT full_name, email, phone, city, country FROM deeksha_submissions WHERE user_id IS NULL ORDER BY phone`)
    assert.deepEqual(rows, [guest.phone, guest.phone, '+60123456781', '+60123456781'].map(phone => ({
      full_name: 'Guest', email: '', phone, city: guest.city, country: guest.country,
    })))
    assert.equal((await db.query('SELECT id FROM user_accounts')).rowCount, 1)
    assert.equal((await db.query('SELECT user_id FROM deeksha_enrollments')).rowCount, 1)
    const dashboard = await client(origin + '/account/dashboard', { headers: { cookie: cookie('user') } })
    assert.equal(dashboard.status, 200)
    const { classRegistrations, deekshaSubmissions } = await dashboard.json()
    assert.equal(classRegistrations.length, 1)
    assert.equal(deekshaSubmissions.length, 1)
  })

  await t.test('the legacy anonymous class form still accepts a name and email', async () => {
    const response = await post(endpoint, {
      ...base, expectedAmount: 5000, classId, fullName: 'Legacy', email: 'legacy@example.org', phone: '+60123456782',
    }, { cookie: '' })
    assert.equal(response.status, 201)
    const order = await response.json()
    assert.equal(order.prefill.email, 'legacy@example.org')
    await paidWebhook(order, 'pay_legacy')
    const reference = { pendingRegistrationId: order.pendingRegistrationId }
    assert.equal((await post('/registrations/payment-status', reference, { cookie: '' })).status, 404)
    const result = await post('/registrations/payment-status', { ...reference, email: order.prefill.email }, { cookie: '' })
    assert.equal((await result.json()).status, 'VERIFIED')
  })

  gatewayStatus = 'created'
  await t.test('two tabs use the same Deeksha invoice and payable order', async () => {
    const id = await upload('deeksha-programs', 'program')
    const before = orders.size
    const checkout = () => post('/deeksha-submissions/payment-order',
      { ...base, programIds: [id], expectedAmount: 5000 }, { 'X-Forwarded-For': '192.0.2.90' })
    const responses = await Promise.all([checkout(), checkout()])
    assert.deepEqual(responses.map(r => r.status).sort(), [200, 201])
    const pair = await Promise.all(responses.map(r => r.json()))
    assert.equal(pair[0].orderId, pair[1].orderId)
    assert.equal(orders.size, before + 1)
  })
  await t.test('concurrent checkouts share one order and keep separate family attendees', async () => {
    const headers = { 'X-Forwarded-For': '192.0.2.35' }
    const otherClass = await upload('upcoming-classes', 'upcomingClass')
    const body = { ...base, classId: otherClass, expectedAmount: 5000 }
    const before = orders.size
    const checkout = fields => post(endpoint, { ...body, ...fields }, headers)
    const pair = await Promise.all([checkout(), checkout()])
    assert.deepEqual(pair.map(r => r.status).sort(), [200, 201])
    const [first, second] = await Promise.all(pair.map(r => r.json()))
    assert.equal(first.orderId, second.orderId)
    assert.equal(first.pendingRegistrationId, second.pendingRegistrationId)
    assert.equal(orders.size, before + 1)
    const family = { attendeeRelation: 'CHILD', attendeeName: 'Anu' }
    const child = await (await checkout(family)).json()
    assert.notEqual(child.orderId, first.orderId)
    const again = await checkout({ ...family, attendeeName: ' ANU ' })
    assert.equal((await again.json()).orderId, child.orderId)
    assert.equal((await checkout({ ...family, attendeeName: 'Bala' })).status, 201)
    const gateway = orders.get(first.orderId)
    gateway.status = 'attempted'
    gateway.payments = [{ order_id: first.orderId, status: 'authorized' }]
    assert.equal((await checkout()).status, 409)
    gateway.payments[0].status = 'failed'
    assert.equal((await (await checkout()).json()).orderId, first.orderId)
    gateway.status = 'paid'
    gateway.payments = [{ id: 'pay_recovery', order_id: first.orderId, status: 'captured',
      amount: first.amount, currency: first.currency }]
    assert.equal((await (await checkout()).json()).status, 'VERIFIED')
    await paidWebhook(first, 'pay_recovery')
    assert.equal((await checkout()).status, 409)
    assert.equal(orders.size, before + 3)
    assert.equal((await db.query('SELECT id FROM class_registrations WHERE class_id=$1', [otherClass])).rowCount, 1)
  })

  await t.test('guest reuse requires both private references and matching contact', async () => {
    const headers = { cookie: '', 'X-Forwarded-For': '192.0.2.36' }
    const body = { ...guest, phone: '+60123456783', classId }
    const first = await (await post(endpoint, body, headers)).json()
    const retry = { ...body, pendingRegistrationId: first.pendingRegistrationId, razorpayOrderId: first.orderId }
    assert.equal((await (await post(endpoint, retry, headers)).json()).orderId, first.orderId)
    assert.notEqual((await (await post(endpoint, { ...retry, razorpayOrderId: 'order_wrong' }, headers)).json()).orderId, first.orderId)
  })

  await t.test('personal codes reserve one checkout, lock local currency and reconcile paid orders', async () => {
    const admin = { cookie: cookie('admin') }
    const path = '/admin/personal-classes'
    const details = { title: 'Private lesson', country: 'US', amount: '100', expiry: '2099-12-31' }
    assert.equal((await post(path, details)).status, 401)
    assert.equal((await post(path, { ...details, expiry: '2020-01-01' }, admin)).status, 400)
    const { code } = await (await post(path, details, admin)).json()
    const quote = () => post('/personal-classes/quote', { code })
    const original = await (await quote()).json()
    assert.equal(original.amount, 120)
    assert.equal(original.currency, 'USD')
    const edit = () => client(origin + path + '/' + original.id, { method: 'PATCH',
      headers: { ...admin, 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: '200' }) })
    assert.equal((await edit()).status, 204)
    const checkout = data => post('/personal-classes/checkout', { ...data, code })
    assert.equal((await checkout(original)).status, 409)
    const current = await (await quote()).json()
    assert.equal(current.amount, 240)
    assert.equal((await checkout({ ...current, currency: 'INR' })).status, 409)
    const before = orders.size
    const results = await Promise.all([checkout(current), checkout(current)])
    const order = await results.find(r => r.ok).json()
    assert.equal((await (await checkout(current)).json()).orderId, order.orderId)
    assert.equal((await edit()).status, 409)
    const { rows: [other] } = await db.query("INSERT INTO user_accounts(full_name) VALUES ('Other') RETURNING id")
    const stranger = 'brahmam_user=' + jwt.sign({ id: other.id }, config.jwtSecret,
      { issuer: 'brahmam-foundation', audience: 'brahmam-user' })
    assert.equal((await post('/personal-classes/quote', { code }, { cookie: stranger })).status, 404)
    assert.equal((await post('/personal-classes/verify', { razorpay_order_id: order.orderId,
      razorpay_payment_id: 'pay_personal', razorpay_signature: 'bad' })).status, 400)
    await paidWebhook({ ...order, amount: 1 }, 'pay_wrong')
    assert.equal((await (await quote()).json()).paid, false)
    await paidWebhook(order, 'pay_personal')
    await paidWebhook(order, 'pay_personal')
    assert.equal((await (await checkout(current)).json()).paid, true)
    assert.equal(orders.size, before + 1)
    const mine = await (await client(origin + '/account/invoices', { headers: { cookie: cookie('user') } })).json()
    assert.equal(mine.find(i => i.kind === 'personal').status, 'VERIFIED')
    const listing = await (await client(origin + path, { headers: admin })).json()
    assert.equal(listing[0].razorpay_payment_id, 'pay_personal')
  })

  await t.test('guest personal checkout uses one private browser claim and the country on the code', async () => {
    const admin = { cookie: cookie('admin') }
    const path = '/admin/personal-classes'
    const { code } = await (await post(path, { title: 'Guest lesson', country: 'US', amount: 100, expiry: '2099-12-31' }, admin)).json()
    const quote = (cookie = '') => post('/personal-classes/quote', { guest: true, code }, { cookie })
    const first = await quote()
    assert.equal(first.status, 200)
    const cookieHeader = first.headers.get('set-cookie')
    assert.match(cookieHeader, /HttpOnly/)
    const visitor = { cookie: cookieHeader.split(';')[0] }
    const details = { ...await first.json(), guest: true, code, fullName: 'Guest One', city: 'Boston', country: 'US', phone: '+16175550123' }
    const checkout = (body, headers = visitor) => post('/personal-classes/checkout', body, headers)
    assert.equal((await checkout({ ...details, country: 'IN' })).status, 400)
    assert.equal((await checkout({ ...details, phone: '' })).status, 400)
    assert.equal((await checkout(details, { cookie: '' })).status, 409)
    const before = orders.size
    const order = await (await checkout(details)).json()
    assert.equal(order.amount, 120)
    assert.equal(order.currency, 'USD')
    assert.equal((await quote()).status, 404)
    assert.equal((await post('/personal-classes/quote', { code })).status, 404)
    assert.equal((await checkout({ ...details, fullName: 'Someone else' })).status, 409)
    assert.equal((await (await checkout(details)).json()).orderId, order.orderId)
    assert.equal((await client(origin + path + '/' + details.id, { method: 'PATCH', headers: { ...admin,
      'Content-Type': 'application/json' }, body: JSON.stringify({ amount: '200' }) })).status, 409)
    const paymentId = 'pay_guestPersonal'
    const proof = { guest: true, razorpay_order_id: order.orderId, razorpay_payment_id: paymentId,
      razorpay_signature: createHmac('sha256', config.razorpayKeySecret).update(order.orderId + '|' + paymentId).digest('hex') }
    orders.get(order.orderId).payments = [{ id: paymentId, order_id: order.orderId,
      status: 'captured', currency: order.currency, amount: order.amount }]
    const other = (await quote()).headers.get('set-cookie').split(';')[0]
    assert.equal((await post('/personal-classes/verify', proof, { cookie: other })).status, 409)
    assert.equal((await post('/personal-classes/verify', proof, visitor)).status, 200)
    assert.equal((await (await quote(visitor.cookie)).json()).paid, true)
    assert.equal(orders.size, before + 1)
    const list = await (await client(origin + path, { headers: admin })).json()
    assert.equal(list[0].guest, true)
    assert.equal(list[0].user_id, null)
    assert.equal(list[0].billing_phone, details.phone)
    assert.equal(list[0].status, 'VERIFIED')
    assert.equal(list[0].guest_key, undefined)
  })
})
