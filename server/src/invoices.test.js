import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createInvoiceOrder } from './razorpay.js'
import { config } from './config.js'

const args = {
  title: 'Deeksha', customer: { name: 'One', phone: '+919999999999' }, receipt: 'test',
  programs: [{ title: 'One', feeAmount: 10 }, { title: 'Two', feeAmount: 20 }],
  amount: 3000, currency: 'INR',
}

test('invoice checkout never creates a second order on uncertain or invalid responses', async t => {
  Object.assign(config, { razorpayKeyId: 'test', razorpayKeySecret: 'test' })
  const calls = []
  let failure
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    const body = JSON.parse(options.body)
    assert.deepEqual(body.line_items.map(i => i.amount), [1000, 2000])
    if (failure === 'timeout') throw new DOMException('timeout', 'AbortError')
    return Response.json(failure)
  })
  for (failure of ['timeout', null, { id: 'inv_one', order_id: 'order_one', amount: 2999, amount_due: 2999, currency: 'INR', status: 'issued' }]) {
    await assert.rejects(createInvoiceOrder(args))
  }
  assert.deepEqual(calls, Array(3).fill('https://api.razorpay.com/v1/invoices'))
})

test('only explicit invoice unavailability permits the existing order flow', async t => {
  Object.assign(config, { razorpayKeyId: 'test', razorpayKeySecret: 'test' })
  const calls = []
  t.mock.method(globalThis, 'fetch', async url => {
    calls.push(url.split('/').pop())
    return url.endsWith('/invoices')
      ? Response.json({ error: { code: 'BAD_REQUEST_ERROR', description: 'Invoices not enabled' } }, { status: 400 })
      : Response.json({ id: 'order_one', amount: 3000, currency: 'INR' })
  })
  assert.equal((await createInvoiceOrder(args)).id, 'order_one')
  assert.deepEqual(calls, ['invoices', 'orders'])
})
