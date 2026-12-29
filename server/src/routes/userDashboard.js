import { accountInvoices } from '../paymentHistory.js'
import { Router } from 'express'
import { pool } from '../db.js'
import { authenticateUser } from '../middleware/authenticateUser.js'

const router = Router()

function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return digits.length >= 8 && digits.length <= 15 ? digits : null
}

router.get('/account/invoices', authenticateUser, async (request, response) => {
  response.set('Cache-Control', 'private, no-store').json(await accountInvoices(request.user.id))
})

router.get('/account/dashboard', authenticateUser, async (request, response, next) => {
  try {
    const { rows: accounts } = await pool.query(
      `SELECT id, full_name AS "fullName", phone, whatsapp_number AS "whatsappNumber", email, city, country
       FROM user_accounts WHERE id = $1`,
      [request.user.id],
    )
    const account = accounts[0]
    if (!account) return response.status(401).json({ message: 'User account not found.' })

    const classes = await pool.query(
        `SELECT cr.id, cr.class_id AS "classId", cr.class_title AS "classTitle", cr.payment_status AS "paymentStatus",
          cr.full_name AS "attendeeName", cr.attendee_relation AS "attendeeRelation",
          cr.attendee_phone AS "attendeePhone", cr.payer_name AS "payerName",
          cr.payment_method AS "paymentMethod", cr.fee_amount AS "feeAmount", cr.currency AS currency,
          cr.non_refundable AS "nonRefundable", cr.created_at AS "createdAt", uc.translations AS "classTranslations",
          CASE WHEN cr.payment_status IN ('VERIFIED', 'APPROVED') THEN COALESCE(uc.meeting_url, '') ELSE '' END AS "meetingUrl"
         FROM class_registrations cr
         LEFT JOIN upcoming_classes uc ON uc.id = cr.class_id
         WHERE cr.user_id = $1
         ORDER BY cr.created_at DESC, cr.id DESC`,
        [account.id],
      )
    const deeksha = await pool.query(
        `SELECT ds.id, ds.selected_programs AS "selectedPrograms", ds.created_at AS "createdAt",
          ds.fee_amount::double precision AS "feeAmount", ds.currency AS currency, ds.non_refundable AS "nonRefundable",
          ds.payment_method AS "paymentMethod", ds.payment_status AS "paymentStatus",
          ds.razorpay_payment_id AS "razorpayPaymentId",
          COALESCE(
            jsonb_agg(
              jsonb_build_object('id', dp.id, 'title', dp.title, 'translations', dp.translations, 'meetingUrl', dp.meeting_url)
              ORDER BY dp.sort_order ASC, dp.id ASC
            ) FILTER (WHERE ds.payment_status = 'VERIFIED' AND dp.id IS NOT NULL AND dp.meeting_url <> ''),
            '[]'::jsonb
          ) AS "meetingLinks"
          , COALESCE(
            jsonb_agg(
              jsonb_build_object('id', dp.id, 'title', dp.title, 'translations', dp.translations)
              ORDER BY dp.sort_order ASC, dp.id ASC
            ) FILTER (WHERE dp.id IS NOT NULL),
            '[]'::jsonb
          ) AS "programContent"
         FROM deeksha_submissions ds
         LEFT JOIN LATERAL jsonb_array_elements(ds.selected_programs) AS selected_program ON TRUE
         LEFT JOIN deeksha_programs dp
           ON (selected_program ->> 'id') ~ '^[0-9]+$'
          AND dp.id = (selected_program ->> 'id')::bigint
         WHERE ds.user_id = $1
         GROUP BY ds.id
         ORDER BY MAX(ds.created_at) DESC, ds.id DESC`,
        [account.id],
      )

    response.set('Cache-Control', 'private, no-store')
    return response.json({
      user: {
        ...account,
        id: String(account.id),
        phone: account.phone ? `+${account.phone}` : null,
        whatsappNumber: account.whatsappNumber ? `+${account.whatsappNumber}` : null,
      },
      classRegistrations: classes.rows.map((item) => ({
        ...item,
        id: String(item.id),
        classId: item.classId == null ? null : String(item.classId),
      })),
      deekshaSubmissions: deeksha.rows.map((item) => ({ ...item, id: String(item.id) })),
    })
  } catch (error) {
    return next(error)
  }
})

router.patch('/account/whatsapp', authenticateUser, async (request, response, next) => {
  const whatsappNumber = normalizePhone(request.body?.whatsappNumber)
  if (!whatsappNumber) {
    return response.status(400).json({ message: 'Enter a valid WhatsApp number with country code.' })
  }

  try {
    const { rows } = await pool.query(
      `UPDATE user_accounts
          SET whatsapp_number = $1, updated_at = NOW()
        WHERE id = $2
        RETURNING whatsapp_number AS "whatsappNumber"`,
      [whatsappNumber, request.user.id],
    )
    if (!rows[0]) return response.status(404).json({ message: 'User account not found.' })
    response.set('Cache-Control', 'private, no-store')
    return response.json({ whatsappNumber: `+${rows[0].whatsappNumber}` })
  } catch (error) {
    return next(error)
  }
})

export { router as userDashboardRouter }
