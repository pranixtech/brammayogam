import { createHash, randomBytes } from 'node:crypto'
import { Router } from 'express'
import rateLimit, { ipKeyGenerator } from 'express-rate-limit'
import { pool } from '../db.js'
import { config } from '../config.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { guestContact, isGuestOrder } from '../guestRegistration.js'
import { optionallyAuthenticateUser } from '../middleware/authenticateUser.js'
import { registrationAmount } from '../registrationAmount.js'
import { registrationQuote, supportsCurrency } from '../registrationCurrency.js'
import { currencyForCountry } from '../countryCurrency.js'
import { createInvoiceOrder, getRazorpayOrderPayments, razorpayIsConfigured, validCheckoutSignature } from '../razorpay.js'

export const personalClassesRouter = Router()
const router = personalClassesRouter
const admin = '/admin/personal-classes'
const today = "(now() AT TIME ZONE 'Asia/Kolkata')::date"
const unavailable = 'Invalid, expired or unavailable access code.'
const fail = (message, statusCode = 400) => { throw Object.assign(new Error(message), { statusCode }) }

router.use(admin, authenticateAdmin, (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.get(admin, async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT p.id, p.title, p.code, p.country, p.inr_paise, p.expires_on::text AS expiry,
      p.expires_on < ${today} AS expired, p.checkout_at AS created_at, p.user_id,
      p.invoice_id, p.razorpay_order_id, p.razorpay_payment_id, p.paid_at AS payment_verified_at,
      CASE WHEN p.paid_at IS NULL THEN 'CREATED' ELSE 'VERIFIED' END AS status,
      p.fee_amount, p.currency, COALESCE(u.full_name,p.guest_name) AS full_name, p.guest_city, p.guest_key IS NOT NULL AS guest, u.registration_code AS "registrationCode",
      u.email AS billing_email, COALESCE(u.whatsapp_number,u.phone,p.guest_phone) AS billing_phone
    FROM personal_classes p LEFT JOIN user_accounts u ON u.id=p.user_id ORDER BY p.id DESC`)
  res.json(rows)
})

function fee(value) {
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(String(value)) || value < 1 || value > 500000) fail('Enter ₹1 to ₹5,00,000.')
  return Math.round(Number(value) * 100)
}

router.post(admin, async (req, res) => {
  const { title, country, expiry, amount } = req.body
  const paise = fee(amount)
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 90) fail('Enter the class name.')
  if (!/^[A-Z]{2}$/.test(country) || !supportsCurrency(currencyForCountry(country))) fail('Unsupported country or currency.')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiry) || !Number.isFinite(Date.parse(expiry)) ||
      new Date(expiry).toISOString().slice(0, 10) !== expiry) fail('Invalid expiry date.')
  await price(paise, country)
  const code = randomBytes(8).toString('hex').toUpperCase()
  const result = await pool.query(`INSERT INTO personal_classes (code,title,country,inr_paise,expires_on)
    SELECT $1,$2,$3,$4,$5::date WHERE $5::date >= ${today}`, [code, title.trim(), country, paise, expiry])
  if (!result.rowCount) fail('Choose today or a future date (IST).')
  res.status(201).json({ code })
})

router.patch(admin + '/:id', async (req, res) => {
  const paise = fee(req.body.amount)
  if (!/^\d{1,18}$/.test(req.params.id)) fail(unavailable)
  const { rows } = await pool.query('SELECT country FROM personal_classes WHERE id=$1', [req.params.id])
  if (!rows.length) fail(unavailable)
  await price(paise, rows[0].country)
  const result = await pool.query(`UPDATE personal_classes SET inr_paise=$2
    WHERE id=$1 AND user_id IS NULL AND guest_key IS NULL AND expires_on >= ${today}`, [req.params.id, paise])
  if (!result.rowCount) fail('This code has expired or checkout has started.', 409)
  res.sendStatus(204)
})

async function price(paise, country) {
  const quote = await registrationQuote(country)
  const result = registrationAmount(paise, quote)
  if (!result) fail('Exchange rate unavailable. Please try again later.', 503)
  if (!result.payable) fail('This amount is outside Razorpay limits for ' + quote.currency + '.')
  return result
}

const guestCookie = 'brahmam_personal_guest'
router.use('/personal-classes', optionallyAuthenticateUser,
  rateLimit({ windowMs: 60000, limit: 30, keyGenerator: req => req.user?.id ? 'user:' + req.user.id : ipKeyGenerator(req.ip),
    message: { message: 'Please wait a minute before trying again.' } }),
  (req, res, next) => {
    res.set('Cache-Control', 'private, no-store')
    req.guestKey = null
    if (isGuestOrder(req)) {
      // A code or a matching phone number alone cannot reopen an assigned checkout.
      let token = req.cookies[guestCookie]
      if (!/^[a-f0-9]{64}$/.test(token)) {
        if (req.path !== '/quote') fail('Check the code again with cookies enabled.', 409)
        token = randomBytes(32).toString('hex')
        res.cookie(guestCookie, token, { path: '/api/personal-classes', httpOnly: true,
          secure: config.cookieSecure, sameSite: 'lax', maxAge: 90 * 86400000 })
      }
      req.guestKey = createHash('sha256').update(token).digest('hex')
    } else if (!req.user?.id) fail('Sign in or continue as guest.', 401)
    next()
  })

// Only signed webhook events or server-fetched Razorpay payments reach this update.
export async function capturePersonalPayment(payment) {
  if (payment?.status !== 'captured' || !payment.id || !payment.order_id) return false
  const result = await pool.query(`UPDATE personal_classes SET paid_at=COALESCE(paid_at,now()), razorpay_payment_id=$2
    WHERE razorpay_order_id=$1 AND amount=$3 AND currency=$4
    AND (razorpay_payment_id IS NULL OR razorpay_payment_id=$2)`,
  [payment.order_id, payment.id, payment.amount, payment.currency])
  return result.rowCount === 1
}

async function reconcile(row, paymentId) {
  if (row.paid_at) return true
  const { items } = await getRazorpayOrderPayments(row.razorpay_order_id)
  const payment = items?.find(p => p.order_id === row.razorpay_order_id && p.status === 'captured' &&
    (!paymentId || p.id === paymentId) && p.amount === row.amount && p.currency === row.currency)
  if (payment) return capturePersonalPayment(payment)
  if (!Array.isArray(items) || items.some(p => p.status !== 'failed')) {
    fail('Payment is being confirmed. Check again before retrying.', 409)
  }
  return false
}

async function lookup(req) {
  const code = String(req.body.code ?? '').trim().toUpperCase()
  const { rows: [row] } = await pool.query(`SELECT *, expires_on::text AS expiry,
    expires_on < ${today} AS expired FROM personal_classes
    WHERE code=$1 AND ((user_id IS NULL AND guest_key IS NULL) OR user_id=$2 OR guest_key=$3)`,
  [code, req.user?.id, req.guestKey])
  if (!row) fail(unavailable, 404)
  const paid = Boolean(row.razorpay_order_id && await reconcile(row))
  if (row.expired && !paid) fail(unavailable, 410)
  if (row.checkout_at && !row.razorpay_order_id) fail('Checkout is being prepared. If this continues, contact the administrator.', 409)
  const value = row.razorpay_order_id ? { amount: row.amount, currency: row.currency, feeAmount: Number(row.fee_amount) }
    : await price(row.inr_paise, row.country)
  return { id: row.id, title: row.title, country: row.country, expiry: row.expiry, paid,
    inrPaise: row.inr_paise, orderId: row.razorpay_order_id, ...value }
}

router.post('/personal-classes/quote', async (req, res) => res.json(await lookup(req)))

router.post('/personal-classes/checkout', async (req, res) => {
  const q = await lookup(req)
  if (q.paid) return res.json({ paid: true })
  if (!razorpayIsConfigured()) fail('Online payments are unavailable.', 503)
  if (['id', 'amount', 'currency', 'inrPaise'].some(key => req.body[key] !== q[key])) {
    fail('The amount has changed. Check your code again.', 409)
  }
  let customer
  if (req.guestKey) {
    const contact = guestContact(req.body)
    const name = typeof req.body.fullName === 'string' ? req.body.fullName.trim() : ''
    if (!name || name.length > 100) fail('Enter your full name.')
    if (contact.country !== q.country) fail('The country must match the access code.')
    customer = { name, phone: contact.phone, city: contact.city, registration_code: 'Guest' }
    const { rows: [existing] } = await pool.query('SELECT guest_name, guest_phone, guest_city FROM personal_classes WHERE id=$1 AND guest_key=$2',
      [q.id, req.guestKey])
    if (existing && (existing.guest_phone !== customer.phone || existing.guest_name !== name || existing.guest_city !== contact.city)) {
      fail('Use the original guest details to resume checkout.', 409)
    }
  } else {
    const { rows } = await pool.query(`SELECT full_name AS name, email, COALESCE(whatsapp_number, phone) AS phone,
      registration_code FROM user_accounts WHERE id=$1`, [req.user.id])
    customer = rows[0]
  }
  let orderId = q.orderId
  if (!orderId) {
    // Persist the claim before calling Razorpay. Concurrent requests cannot issue two invoices.
    const claim = await pool.query(`UPDATE personal_classes SET user_id=$2, checkout_at=now(),
      amount=$4, currency=$5, fee_amount=$6, guest_key=$7, guest_name=$8, guest_phone=$9, guest_city=$10
      WHERE id=$1 AND ((user_id IS NULL AND guest_key IS NULL) OR user_id=$2 OR
        (guest_key=$7 AND guest_name=$8 AND guest_phone=$9 AND guest_city=$10))
      AND inr_paise=$3 AND checkout_at IS NULL AND expires_on >= ${today}`,
    [q.id, req.user?.id, q.inrPaise, q.amount, q.currency, q.feeAmount, req.guestKey,
      req.guestKey ? customer.name : null, req.guestKey ? customer.phone : null, customer.city])
    if (!claim.rowCount) fail('Checkout changed. Check your code again.', 409)
    let order
    try {
      order = await createInvoiceOrder({ title: q.title, customer, amount: q.amount, currency: q.currency,
        receipt: 'personal_' + q.id, notes: { service: 'personal', user: customer.registration_code },
        expireBy: Date.parse(q.expiry + 'T23:59:59+05:30') / 1000 })
    } catch (error) {
      // Only a definitive refusal permits another attempt. Keep ownership on retry.
      if (error.rejected) await pool.query('UPDATE personal_classes SET checkout_at=NULL WHERE id=$1', [q.id])
      throw error
    }
    if (!/^order_[A-Za-z0-9]+$/.test(order.id) || order.amount !== q.amount || order.currency !== q.currency) {
      fail('Razorpay order mismatch. Contact the administrator.', 502)
    }
    orderId = order.id
    await pool.query('UPDATE personal_classes SET razorpay_order_id=$2, invoice_id=$3 WHERE id=$1',
      [q.id, orderId, order.invoiceId ?? null])
  }
  res.json({ orderId, amount: q.amount, currency: q.currency, keyId: config.razorpayKeyId,
    organizationName: 'Brahmam Foundation', prefill: { name: customer.name, email: customer.email, contact: customer.phone } })
})

router.post('/personal-classes/verify', async (req, res) => {
  const { razorpay_order_id: orderId, razorpay_payment_id: paymentId, razorpay_signature: signature } = req.body
  if (!orderId || !paymentId || !validCheckoutSignature({ orderId, paymentId, signature })) fail('Invalid payment signature.')
  const { rows: [row] } = await pool.query('SELECT * FROM personal_classes WHERE razorpay_order_id=$1 AND (user_id=$2 OR guest_key=$3)',
    [orderId, req.user?.id, req.guestKey])
  if (!row || !await reconcile(row, paymentId)) fail('Payment not confirmed. Check your code again.', 409)
  res.json({ paid: true })
})
