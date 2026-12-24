import { pool } from './db.js'

function paymentError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

// Guest purchases live in submissions and never grant access to an account.
export async function checkDeekshaAvailability(db, userId, phone, programIds) {
  const existing = userId
    ? await db.query(
      `SELECT 1 FROM deeksha_enrollments
       WHERE user_id = $1 AND program_id = ANY($2::bigint[])
       LIMIT 1`,
      [userId, programIds],
    )
    : await db.query(
      `SELECT 1 FROM deeksha_submissions
       WHERE payment_status = 'VERIFIED' AND phone = $1
         AND EXISTS (
           SELECT 1 FROM jsonb_array_elements(selected_programs) program
           WHERE program->>'id' = ANY($2::text[])
         )
       LIMIT 1`,
      [phone, programIds],
    )
  if (existing.rows.length) throw paymentError('You have already paid for one or more selected Deeksha programs.', 409)
}

export async function finalizeDeekshaPayment({ pendingId, orderId, paymentId, verifiedBy, expectedUserId = undefined }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const pendingResult = await client.query(
      `SELECT * FROM deeksha_payment_orders
       WHERE id = $1 FOR UPDATE`,
      [pendingId],
    )
    const pending = pendingResult.rows[0]
    if (!pending) throw paymentError('Deeksha payment request not found.', 404)
    if (expectedUserId !== undefined && String(pending.user_id) !== String(expectedUserId)) {
      throw paymentError('This payment does not belong to your account.', 403)
    }
    if (pending.razorpay_order_id !== orderId) throw paymentError('Razorpay order details do not match.')

    if (pending.status === 'VERIFIED' && pending.submission_id) {
      await client.query('COMMIT')
      return { submissionId: String(pending.submission_id), created: false }
    }
    if (pending.status !== 'CREATED') throw paymentError('This Deeksha payment request is no longer active.', 409)

    if (pending.user_id) {
      await client.query('SELECT id FROM user_accounts WHERE id = $1 FOR UPDATE', [pending.user_id])
    } else {
      // Serialize concurrent callbacks for different guest orders on the same WhatsApp number.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['deeksha:' + pending.phone])
    }
    const selectedPrograms = Array.isArray(pending.selected_programs) ? pending.selected_programs : []
    const programIds = selectedPrograms
      .map((program) => Number(program?.id))
      .filter((id) => Number.isSafeInteger(id) && id > 0)
    if (!programIds.length || programIds.length !== selectedPrograms.length) {
      throw paymentError('The selected Deeksha programs are invalid.', 409)
    }

    await checkDeekshaAvailability(client, pending.user_id, pending.phone, programIds)

    const submissionResult = await client.query(
      `INSERT INTO deeksha_submissions
        (full_name, email, phone, city, country, message, selected_programs, user_id,
         fee_amount, non_refundable, amount_paise, currency, payment_method, payment_status,
         payment_verified_by, payment_verified_at, razorpay_order_id, razorpay_payment_id,
         whatsapp_confirmation_status)
       VALUES
        ($1, $2, $3, $4, $5, $6, $7::jsonb, $8,
         $9, $10, $11, $12, 'RAZORPAY', 'VERIFIED', $13, NOW(), $14, $15, 'PENDING')
       RETURNING id, created_at AS "createdAt"`,
      [
        pending.full_name,
        pending.email,
        pending.phone,
        pending.city,
        pending.country,
        pending.message,
        JSON.stringify(selectedPrograms),
        pending.user_id,
        pending.fee_amount,
        pending.non_refundable,
        pending.amount_paise,
        pending.currency,
        verifiedBy,
        orderId,
        paymentId,
      ],
    )
    const submission = submissionResult.rows[0]
    if (pending.user_id) {
      await client.query(
        `INSERT INTO deeksha_enrollments (user_id, program_id, submission_id)
         SELECT $1, program_id, $2
         FROM unnest($3::bigint[]) AS program_id`,
        [pending.user_id, submission.id, programIds],
      )
    }
    await client.query(
      `UPDATE deeksha_payment_orders
       SET status = 'VERIFIED', razorpay_payment_id = $1, submission_id = $2, verified_at = NOW()
       WHERE id = $3`,
      [paymentId, submission.id, pending.id],
    )
    await client.query('COMMIT')
    return { submissionId: String(submission.id), created: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    if (error.code === '23505') throw paymentError('You have already paid for one or more selected Deeksha programs.', 409)
    throw error
  } finally {
    client.release()
  }
}
