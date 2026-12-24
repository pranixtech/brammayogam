import { randomUUID } from 'node:crypto'
import { config } from './config.js'
import { pool } from './db.js'
import { createRazorpayOrder, getRazorpayOrderPayments, validCheckoutSignature } from './razorpay.js'

function reject(message, statusCode = 409) {
  throw Object.assign(new Error(message), { statusCode })
}

// Both signed webhooks and authenticated checkout recovery use the original order amount.
// Never depend on the current price or code to record money that was already captured.
export async function captureRecordingPayment(db, payment) {
  if (!payment?.id || !payment.order_id || payment.status !== 'captured' || payment.amount_refunded > 0) return false
  const result = await db.query(
    `UPDATE recording_orders SET payment_id = $2, paid_at = COALESCE(paid_at, NOW())
     WHERE order_id = $1 AND amount = $3 AND currency = $4 AND (payment_id IS NULL OR payment_id = $2)`,
    [payment.order_id, payment.id, payment.amount, payment.currency],
  )
  return result.rowCount === 1
}

async function reconcile(db, row, expectedId) {
  if (row.paid_at) return true
  const payments = await getRazorpayOrderPayments(row.order_id)
  const captured = payments.items?.find((item) => item.status === 'captured' && item.order_id === row.order_id)
  if (!captured) {
    if (payments.items?.some((item) => item.status === 'authorized')) reject('Payment is processing. Check payment status again shortly.')
    return false
  }
  if ((expectedId && expectedId !== captured.id) || !(await captureRecordingPayment(db, captured))) {
    reject('The payment details do not match the original order. Contact support.')
  }
  return true
}

export async function confirmRecordingPayment(userId, body) {
  const { orderId, paymentId, signature } = body ?? {}
  if (typeof orderId !== 'string' || !/^order_[a-zA-Z0-9]+$/.test(orderId)) reject('Invalid order.', 400)
  const { rows: [row] } = await pool.query(
    'SELECT order_id, paid_at FROM recording_orders WHERE order_id = $1 AND user_id = $2', [orderId, userId],
  )
  if (!row) reject('Order not found.', 404)
  if (paymentId !== undefined || signature !== undefined) {
    if (typeof paymentId !== 'string' || typeof signature !== 'string' ||
        !validCheckoutSignature({ orderId: row.order_id, paymentId, signature })) reject('Invalid checkout signature.', 400)
  }
  return { paid: await reconcile(pool, row, paymentId) }
}

export async function startRecordingPayment(userId, accessId, body) {
  const { classId, currency, amount } = body ?? {}
  if (!['INR', 'USD'].includes(currency) || !Number.isSafeInteger(amount)) reject('Choose a valid price.', 400)
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    // Serialize checkout attempts for one user so double clicks reuse the same order.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['recordings:' + userId])
    const { rows: [offer] } = await db.query(
      `SELECT o.*, u.full_name, u.email, u.phone FROM recording_offers o CROSS JOIN user_accounts u
       WHERE o.access_id = $1 AND u.id = $2 AND o.expires_at > NOW()
       AND EXISTS (SELECT 1 FROM class_recordings v WHERE v.class_id = o.class_id)`, [accessId, userId],
    )
    if (!offer || offer.class_id !== classId) reject('Class access changed. Enter the current class code.', 403)
    const price = currency === 'USD' ? offer.price_usd : offer.price_inr
    if (!price || price !== amount) reject('The class price changed. Enter the code again for the latest price.')
    const { rows: [previous] } = await db.query(
      `SELECT * FROM recording_orders WHERE user_id = $1 AND class_id = $2
       ORDER BY paid_at DESC NULLS LAST, created_at DESC LIMIT 1`, [userId, classId],
    )
    if (previous && await reconcile(db, previous)) {
      await db.query('COMMIT')
      return { paid: true }
    }
    let orderId = previous?.order_id
    if (!previous || previous.currency !== currency || previous.amount !== price) {
      const order = await createRazorpayOrder({
        amount: price, currency, receipt: 'rec_' + randomUUID(),
        notes: { purpose: 'class_recordings', class_id: classId, account_id: String(userId) },
      })
      if (!order.id || order.amount !== price || order.currency !== currency) reject('Invalid Razorpay order.', 502)
      orderId = order.id
      await db.query(
        'INSERT INTO recording_orders (order_id, user_id, class_id, amount, currency) VALUES ($1,$2,$3,$4,$5)',
        [orderId, userId, classId, price, currency],
      )
    }
    await db.query('COMMIT')
    return {
      orderId, keyId: config.razorpayKeyId, amount: price, currency, organizationName: 'Brahmam Foundation',
      prefill: { name: offer.full_name, email: offer.email || '', contact: offer.phone || '' },
    }
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}
