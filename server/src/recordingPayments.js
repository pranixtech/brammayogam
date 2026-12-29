import { randomUUID } from 'node:crypto'
import { config } from './config.js'
import { pool } from './db.js'
import { priceRegistration, supportsCurrency } from './registrationCurrency.js'
import { createInvoiceOrder, getRazorpayOrderPayments, validCheckoutSignature } from './razorpay.js'

function reject(message, statusCode = 409) {
  throw Object.assign(new Error(message), { statusCode })
}

// SQL aliases: c = class, o = offer, v = video, p = order.
export const activeRecording = '(v.delete_at IS NULL OR v.delete_at > clock_timestamp())'
export const coversVideo = 'p.class_id = v.class_id AND (p.recording_id = v.id OR v.id = ANY(p.legacy_recording_ids))'
// $2 is the signed-in user's grant for this recording only. Recheck the live
// class offer so code rotation or expiry also invalidates existing grants.
export const hasCode = 'o.access_id = $2::uuid AND o.expires_at > clock_timestamp()'
export const sessionGrant = 'EXISTS (SELECT 1 FROM recording_access_grants g WHERE g.recording_id = v.id AND g.user_id = $1)'
export const canCheckout = `(v.price_inr > 0 AND ${hasCode} AND NOT ${sessionGrant})`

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
  const { classId, recordingId, currency, amount, deleteAt = null } = body ?? {}
  if (typeof recordingId !== 'string' || !/^[1-9]\d{0,18}$/.test(recordingId)) reject('Select a session.', 400)
  if (!supportsCurrency(currency) || !Number.isSafeInteger(amount)) reject('Choose a valid price.', 400)
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    // Serialize checkout attempts for one user so double clicks reuse the same order.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['recordings:' + userId])
    const { rows: [offer] } = await db.query(
      `SELECT v.class_id, v.title, v.price_inr,
              v.delete_at, u.full_name, u.email, u.phone, u.country
       FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
       LEFT JOIN recording_offers o ON o.class_id = c.id CROSS JOIN user_accounts u
       WHERE u.id = $1 AND ${canCheckout}
         AND v.id::text = $3 AND ${activeRecording}
       FOR SHARE OF c, v`, [userId, accessId, recordingId],
    )
    if (!offer || offer.class_id !== classId) reject('Class access changed. Enter the current class code.', 403)
    if ((offer.delete_at?.toISOString() ?? null) !== deleteAt) reject('The viewing period changed. Refresh before paying.')
    const { amountPaise: price } = await priceRegistration([offer.price_inr / 100], offer.country, body, 100_000_000)
    if (price !== amount) reject('The session price changed. Refresh before paying.')
    const { rows: [previous] } = await db.query(
      `SELECT p.* FROM recording_orders p JOIN class_recordings v ON ${coversVideo}
       WHERE p.user_id = $1 AND p.class_id = $2 AND v.id = $3
       ORDER BY p.paid_at DESC NULLS LAST, p.created_at DESC LIMIT 1`, [userId, classId, recordingId],
    )
    if (previous && await reconcile(db, previous)) {
      await db.query('COMMIT')
      return { paid: true, orderId: previous.order_id }
    }
    let orderId = previous?.order_id
    if (!previous?.recording_id || previous.currency !== currency || previous.amount !== price) {
      const order = await createInvoiceOrder({
        title: offer.title || 'Class recording #' + recordingId,
        customer: { name: offer.full_name, email: offer.email, phone: offer.phone },
        amount: price, currency, receipt: 'rec_' + randomUUID(),
        notes: { purpose: 'class_recordings', class_id: classId, recording_id: recordingId, account_id: String(userId) },
      })
      if (!order.id || order.amount !== price || order.currency !== currency) reject('Invalid Razorpay order.', 502)
      orderId = order.id
      await db.query(
        `INSERT INTO recording_orders (order_id, user_id, class_id, amount, currency, recording_id, recording_title, invoice_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [orderId, userId, classId, price, currency, recordingId, offer.title, order.invoiceId],
      )
    }
    // Waiting for the advisory lock, an exchange rate or the gateway can cross the deadline.
    // Recheck the live grant before releasing any new or reused order to checkout.
    const { rowCount } = await db.query(
      `SELECT 1 FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
       LEFT JOIN recording_offers o ON o.class_id = c.id
       WHERE v.id = $3 AND ${activeRecording} AND ${canCheckout}`, [userId, accessId, recordingId],
    )
    if (!rowCount) reject('Class access changed. Enter the current class code.', 403)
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
