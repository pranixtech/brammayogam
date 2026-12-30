import crypto from 'node:crypto'
import { config } from './config.js'
import { supportsCurrency, currencyDivisors } from './registrationCurrency.js'

const API_BASE_URL = 'https://api.razorpay.com/v1'

export function razorpayIsConfigured() {
  return Boolean(config.razorpayKeyId && config.razorpayKeySecret)
}

function razorpayAuthorization() {
  return `Basic ${Buffer.from(`${config.razorpayKeyId}:${config.razorpayKeySecret}`).toString('base64')}`
}

async function razorpayRequest(path, options = {}) {
  if (!razorpayIsConfigured()) {
    throw Object.assign(new Error('Online payment is temporarily unavailable. Please contact the administrator.'), { statusCode: 503 })
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15_000)
  try {
    const response = await fetch(`${API_BASE_URL}${path}`, {
      ...options,
      signal: controller.signal,
      headers: {
        Authorization: razorpayAuthorization(),
        'Content-Type': 'application/json',
        ...options.headers,
      },
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) {
      const message = payload?.error?.description || 'Razorpay could not complete the request.'
      throw Object.assign(new Error(message), {
        statusCode: response.status >= 500 ? 502 : 400,
        rejected: response.status === 400 && payload?.error?.code === 'BAD_REQUEST_ERROR',
      })
    }
    return payload
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('Razorpay did not respond in time. Please try again.'), { statusCode: 504 })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

// An issued invoice owns the order used by Standard Checkout. Never create a
// second payable order on timeout or expose a hosted payment link on a receipt.
export async function createInvoiceOrder({ amount, currency, receipt, notes, customer, title, programs, expireBy }) {
  if (!supportsCurrency(currency)) throw new Error('Unsupported payment currency.')
  const line = (name, value) => ({ name: name.trim().slice(0, 100), amount: value, quantity: 1, currency })
  let items = programs?.map(p => line(p.title, Math.round(p.feeAmount * currencyDivisors[currency])))
  if (!items?.length || items.some(item => item.amount <= 0) || items.reduce((sum, item) => sum + item.amount, 0) !== amount) {
    items = [line(title, amount)]
  }
  const phone = String(customer.phone || '').replace(/[^0-9]/g, '')
  const unavailable = Symbol('unavailable')
  const invoice = await razorpayRequest('/invoices', {
    method: 'POST',
    body: JSON.stringify({
      type: 'invoice', draft: 0, currency, receipt, notes, line_items: items,
      ...(expireBy && { expire_by: expireBy }),
      customer: {
        name: String(customer.name || 'Customer').trim().slice(0, 50),
        ...(customer.email && { email: customer.email }),
        ...(phone && { contact: '+' + phone }),
      },
      sms_notify: 0, email_notify: 0, partial_payment: false,
    }),
  }).catch(error => {
    // Preserve checkout for accounts/currencies for which Razorpay explicitly
    // refuses invoices. Never fall back after a timeout or ambiguous response.
    if (!error.rejected || !/not (enabled|supported|available|activated)|unsupported currency/i.test(error.message)) throw error
    console.warn('Razorpay invoices unavailable for this checkout. Using standard order.')
    return unavailable
  })
  if (invoice === unavailable) {
    return razorpayRequest('/orders', { method: 'POST', body: JSON.stringify({ amount, currency, receipt, notes }) })
  }
  if (!/^inv_[a-zA-Z0-9]+$/.test(invoice?.id) || !/^order_[a-zA-Z0-9]+$/.test(invoice.order_id)
      || invoice.status !== 'issued' || invoice.amount !== amount || invoice.currency !== currency
      || invoice.amount_due !== amount) {
    throw Object.assign(new Error('Razorpay invoice details do not match checkout.'), { statusCode: 502 })
  }
  return { id: invoice.order_id, invoiceId: invoice.id, amount, currency }
}

export function getRazorpayOrder(orderId) {
  return razorpayRequest(`/orders/${encodeURIComponent(orderId)}`)
}

export function getRazorpayOrderPayments(orderId) {
  return razorpayRequest(`/orders/${encodeURIComponent(orderId)}/payments`)
}

function safeHexEqual(first, second) {
  if (!/^[a-f0-9]{64}$/i.test(String(first)) || !/^[a-f0-9]{64}$/i.test(String(second))) return false
  const firstBuffer = Buffer.from(String(first), 'hex')
  const secondBuffer = Buffer.from(String(second), 'hex')
  return crypto.timingSafeEqual(firstBuffer, secondBuffer)
}

export function validCheckoutSignature({ orderId, paymentId, signature }) {
  if (!config.razorpayKeySecret) return false
  const expected = crypto
    .createHmac('sha256', config.razorpayKeySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex')
  return safeHexEqual(expected, signature)
}

export function validWebhookSignature(rawBody, signature) {
  if (!config.razorpayWebhookSecret || !Buffer.isBuffer(rawBody)) return false
  const expected = crypto
    .createHmac('sha256', config.razorpayWebhookSecret)
    .update(rawBody)
    .digest('hex')
  return safeHexEqual(expected, signature)
}
