import crypto from 'node:crypto'
import { config } from './config.js'
import { supportsCurrency } from './registrationCurrency.js'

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
      throw Object.assign(new Error(message), { statusCode: response.status >= 500 ? 502 : 400 })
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

export function createRazorpayOrder({ amount, currency = 'INR', receipt, notes }) {
  if (!supportsCurrency(currency)) throw new Error('Unsupported payment currency.')
  return razorpayRequest('/orders', {
    method: 'POST',
    body: JSON.stringify({ amount, currency, receipt, notes }),
  })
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
