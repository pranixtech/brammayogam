import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { priceRegistration } from '../registrationCurrency.js'
import { checkDeekshaAvailability, finalizeDeekshaPayment } from '../deekshaPayments.js'
import { guestContact, isGuestOrder, ownsPayment } from '../guestRegistration.js'
import { pool } from '../db.js'
import { cleanTranslations, legacyValue } from '../localizedContent.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser, optionallyAuthenticateUser } from '../middleware/authenticateUser.js'
import { dispatchDeekshaPaymentWhatsAppConfirmation } from '../paymentWhatsApp.js'
import {
  createInvoiceOrder,
  getRazorpayOrder,
  getRazorpayOrderPayments,
  razorpayIsConfigured,
  validCheckoutSignature,
} from '../razorpay.js'

const router = Router()
const allowedImages = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
}
const deekshaImageUpload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDirectory,
    filename: (_request, file, callback) => callback(null, `deeksha-upload-${crypto.randomUUID()}${allowedImages[file.mimetype]}`),
  }),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_request, file, callback) => {
    if (!allowedImages[file.mimetype]) return callback(new Error('Choose a JPG, PNG or WebP image.'))
    return callback(null, true)
  },
})
const submissionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Deeksha submissions. Please try again later.' },
})

const publicProgramColumns = `
  id, title, subtitle, description, benefits, translations,
  CASE WHEN file_name <> '' THEN '/uploads/' || file_name ELSE NULL END AS image,
  fee_amount::double precision AS "feeAmount", non_refundable AS "nonRefundable",
  sort_order AS "sortOrder",
  is_published AS "isPublished", seed_key IS NOT NULL AS "isBuiltIn",
  created_at AS "createdAt", updated_at AS "updatedAt"`

const adminProgramColumns = `${publicProgramColumns}, meeting_url AS "meetingUrl"`

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length <= maxLength ? text : null
}

function positiveId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function cleanProgram(body) {
  const translations = cleanTranslations(body?.translations, {
    title: { required: true, maxLength: 160 }, subtitle: { maxLength: 240 },
    description: { maxLength: 2000 }, benefits: { type: 'list', maxLength: 500, maxItems: 30 },
  })
  const title = legacyValue(translations, 'title')
  const subtitle = legacyValue(translations, 'subtitle')
  const description = legacyValue(translations, 'description')
  const benefits = translations?.en?.benefits?.length ? translations.en.benefits : (translations?.ta?.benefits || [])
  const sortOrder = Number(body?.sortOrder ?? 0)
  const isPublished = body?.isPublished === true || body?.isPublished === 'true'
  const feeAmount = cleanFeeAmount(body?.feeAmount)
  const nonRefundable = cleanBoolean(body?.nonRefundable)
  const meetingUrl = cleanMeetingUrl(body?.meetingUrl)
  if (!title || subtitle === null || description === null || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return null
  if (meetingUrl === null || feeAmount === null || nonRefundable === null) return null
  return { title, subtitle, description, benefits, translations, sortOrder, isPublished, meetingUrl, feeAmount, nonRefundable }
}

function cleanFeeAmount(value) {
  const amount = String(value ?? '').trim()
  if (!/^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(amount)) return null
  const parsed = Number(amount)
  return parsed <= 500000 ? parsed : null
}

function cleanBoolean(value) {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

function requestError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

async function convertDeekshaImage(file) {
  const fileName = `deeksha-${crypto.randomUUID()}.webp`
  const outputPath = path.join(config.uploadDirectory, fileName)
  try {
    await sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toFile(outputPath)
    return { fileName, outputPath, fileSize: (await fs.stat(outputPath)).size }
  } catch (error) {
    await fs.unlink(outputPath).catch(() => undefined)
    throw new Error('The selected Deeksha image could not be processed.', { cause: error })
  } finally {
    await fs.unlink(file.path).catch(() => undefined)
  }
}

async function removeUploadedFile(fileNameOrPath) {
  if (!fileNameOrPath) return
  const targetPath = path.isAbsolute(fileNameOrPath) ? fileNameOrPath : path.join(config.uploadDirectory, fileNameOrPath)
  await fs.unlink(targetPath).catch(() => undefined)
}

function cleanMeetingUrl(value) {
  const url = String(value ?? '').trim()
  if (!url) return ''
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.toLowerCase()
    const isZoom = host === 'zoom.us' || host.endsWith('.zoom.us')
    const isGoogleMeet = host === 'meet.google.com'
    return parsed.protocol === 'https:' && (isZoom || isGoogleMeet) ? parsed.toString() : null
  } catch {
    return null
  }
}

router.get('/deeksha-programs', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${publicProgramColumns} FROM deeksha_programs
       WHERE is_published = TRUE ORDER BY sort_order ASC, id ASC`,
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ programs: rows })
  } catch (error) {
    return next(error)
  }
})

async function deekshaContact(request) {
  if (isGuestOrder(request)) return guestContact(request.body)
  if (!request.user?.id) throw requestError('Sign in or choose Continue as guest.', 401)

  const { rows } = await pool.query(
    'SELECT full_name, email, COALESCE(whatsapp_number, phone) AS phone FROM user_accounts WHERE id = $1',
    [request.user.id],
  )
  const account = rows[0]
  if (!account) throw requestError('User account not found. Please log in again.', 401)
  const city = cleanText(request.body?.city ?? '', 100)
  const country = String(request.body?.country ?? '').trim().toUpperCase()
  if (!account.full_name || !account.phone || city === null) throw requestError('Complete your account and Deeksha details.')
  if (account.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(account.email)) throw requestError('Enter a valid email address.')
  if (country && !/^[A-Z]{2}$/.test(country)) throw requestError('Choose a valid country.')
  return { fullName: account.full_name, email: account.email || '', phone: `+${account.phone}`, city, country }
}

async function deekshaPaymentFields(request) {
  const contact = await deekshaContact(request)
  const userId = request.user?.id ?? null
  const message = cleanText(request.body?.message ?? '', 1000)
  const selectedIds = [...new Set(Array.isArray(request.body?.programIds) ? request.body.programIds.map(positiveId).filter(Boolean) : [])]
  if (message === null) throw requestError('Keep your message under 1,000 characters.')
  if (!selectedIds.length || selectedIds.length > 20) throw requestError('Choose at least one Deeksha program.')
  if (request.body?.consent !== true) throw requestError('Please agree to be contacted about your Deeksha selection.')

  const { rows: programs } = await pool.query(
    `SELECT id, title, fee_amount, non_refundable
     FROM deeksha_programs
     WHERE is_published = TRUE AND id = ANY($1::bigint[])
     ORDER BY sort_order ASC, id ASC`,
    [selectedIds],
  )
  if (programs.length !== selectedIds.length) throw requestError('One or more selected Deeksha programs are no longer available.')

  await checkDeekshaAvailability(pool, userId, contact.phone, selectedIds)

  const { currency, amountPaise, feeAmount, itemAmounts } = await priceRegistration(
    programs.map(program => program.fee_amount), contact.country, request.body,
  )
  const snapshot = programs.map((program, index) => ({
    id: String(program.id),
    title: program.title,
    feeAmount: itemAmounts[index],
    nonRefundable: program.non_refundable,
  }))

  return {
    userId,
    ...contact,
    message,
    snapshot,
    amountPaise,
    feeAmount,
    currency,
    nonRefundable: snapshot.every((program) => program.nonRefundable),
  }
}

async function deekshaCheckout(values) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    // Reuse a matching pending invoice across tabs. Only a signed-in owner
    // can recover it this way. Guest retries rely on their private references.
    if (values.userId) {
      await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['deeksha:' + values.userId])
      await checkDeekshaAvailability(db, values.userId, values.phone, values.snapshot.map(p => p.id))
      const { rows: [pending] } = await db.query(
        `SELECT id, razorpay_order_id FROM deeksha_payment_orders
          WHERE user_id=$1 AND status='CREATED' AND selected_programs=$2::jsonb
            AND amount_paise=$3 AND currency=$4 AND invoice_id IS NOT NULL
          ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [values.userId, JSON.stringify(values.snapshot), values.amountPaise, values.currency])
      if (pending) {
        const order = await getRazorpayOrder(pending.razorpay_order_id)
        if (order.id !== pending.razorpay_order_id || order.amount !== values.amountPaise ||
          order.currency !== values.currency || !['created', 'attempted'].includes(order.status)) {
          throw requestError('Check the previous payment before starting another checkout.', 409)
        }
        await db.query('COMMIT')
        return { pendingId: pending.id, order, created: false }
      }
    }
    const pendingId = crypto.randomUUID()
    const order = await createInvoiceOrder({
      amount: values.amountPaise,
      currency: values.currency,
      title: 'Deeksha programs', programs: values.snapshot,
      customer: { name: values.fullName, email: values.email, phone: values.phone },
      receipt: `deeksha_${pendingId.replaceAll('-', '').slice(0, 24)}`,
      notes: {
        pending_deeksha_id: pendingId,
        program_ids: values.snapshot.map((program) => program.id).join(','),
        user_id: values.userId ? String(values.userId) : 'guest',
      },
    })
    if (!order?.id || order.amount !== values.amountPaise || order.currency !== values.currency) {
      throw requestError('Razorpay returned an invalid order. Please try again.', 502)
    }

    await db.query(
      `INSERT INTO deeksha_payment_orders
        (id, user_id, full_name, email, phone, city, country, message, selected_programs,
         fee_amount, non_refundable, amount_paise, currency, razorpay_order_id, invoice_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10, $11, $12, $13, $14, $15)`,
      [
        pendingId,
        values.userId,
        values.fullName,
        values.email,
        values.phone,
        values.city,
        values.country,
        values.message,
        JSON.stringify(values.snapshot),
        values.feeAmount,
        values.nonRefundable,
        values.amountPaise,
        values.currency,
        order.id, order.invoiceId,
      ],
    )
    await db.query('COMMIT')
    return { pendingId, order, created: true }
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  } finally {
    db.release()
  }
}

router.post('/deeksha-submissions/payment-order', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  try {
    if (!razorpayIsConfigured()) throw requestError('Razorpay payment is not configured. Please contact the administrator.', 503)
    const values = await deekshaPaymentFields(request)
    const { pendingId, order, created } = await deekshaCheckout(values)
    response.set('Cache-Control', 'private, no-store')
    return response.status(created ? 201 : 200).json({
      pendingDeekshaId: pendingId,
      keyId: config.razorpayKeyId,
      orderId: order.id,
      amount: values.amountPaise,
      currency: values.currency,
      organizationName: 'Brahmam Foundation',
      description: values.snapshot.map((program) => program.title).join(', ').slice(0, 250),
      programIds: values.snapshot.map((program) => program.id),
      prefill: values.userId
        ? { name: values.fullName, email: values.email, contact: values.phone }
        : { contact: values.phone },
    })
  } catch (error) {
    return next(error)
  }
})

function sendPaymentConfirmation(submissionId) {
  void dispatchDeekshaPaymentWhatsAppConfirmation(submissionId).catch((error) => {
    console.error(`Payment WhatsApp confirmation failed for Deeksha submission ${submissionId}:`, error.message)
  })
}

router.post('/deeksha-submissions/payment-status', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  try {
    const pendingId = String(request.body?.pendingDeekshaId ?? '')
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingId)) return response.status(400).json({ message: 'Enter a valid payment reference.' })
    const { rows } = await pool.query(
      `SELECT id, user_id, amount_paise, currency, status, submission_id, razorpay_order_id
       FROM deeksha_payment_orders WHERE id = $1`, [pendingId],
    )
    const pending = rows[0]
    if (!pending || !ownsPayment(request, pending)) return response.status(404).json({ message: 'Payment reference not found.' })
    if (pending.status === 'VERIFIED') return response.json({ status: 'VERIFIED', submissionId: String(pending.submission_id) })
    const order = await getRazorpayOrder(pending.razorpay_order_id)
    if (order.status === 'paid' && order.amount === pending.amount_paise && order.currency === pending.currency) {
      const payments = await getRazorpayOrderPayments(order.id)
      const captured = payments.items?.find((item) => item.status === 'captured' && item.order_id === order.id && item.amount === pending.amount_paise && item.currency === pending.currency)
      if (captured) {
        const result = await finalizeDeekshaPayment({ pendingId, orderId: order.id, paymentId: captured.id, verifiedBy: 'Razorpay recovery', expectedUserId: request.user?.id ?? null })
        sendPaymentConfirmation(result.submissionId)
        return response.json({ status: 'VERIFIED', submissionId: result.submissionId })
      }
    }
    return response.json({ status: 'PENDING', gatewayStatus: order.status })
  } catch (error) { return next(error) }
})

router.post('/deeksha-submissions/payment-verify', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  const pendingId = String(request.body?.pendingDeekshaId ?? '')
  const orderId = String(request.body?.razorpayOrderId ?? '')
  const paymentId = String(request.body?.razorpayPaymentId ?? '')
  const signature = String(request.body?.razorpaySignature ?? '')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingId)
      || !/^order_[A-Za-z0-9]+$/.test(orderId)
      || !/^pay_[A-Za-z0-9]+$/.test(paymentId) || !/^[a-f0-9]{64}$/i.test(signature)) {
    return response.status(400).json({ message: 'Razorpay payment details are invalid.' })
  }

  try {
    const pendingResult = await pool.query(
      `SELECT user_id, amount_paise, currency, razorpay_order_id, status, submission_id
       FROM deeksha_payment_orders WHERE id = $1`,
      [pendingId],
    )
    const pending = pendingResult.rows[0]
    if (!pending) return response.status(404).json({ message: 'Deeksha payment request not found.' })
    if (!ownsPayment(request, pending)) return response.status(403).json({ message: 'This payment belongs to another account.' })
    if (pending.razorpay_order_id !== orderId || !validCheckoutSignature({ orderId, paymentId, signature })) {
      return response.status(400).json({ message: 'Razorpay payment verification failed.' })
    }
    if (pending.status === 'VERIFIED' && pending.submission_id) {
      sendPaymentConfirmation(pending.submission_id)
      return response.json({ submissionId: String(pending.submission_id), status: 'VERIFIED' })
    }

    const order = await getRazorpayOrder(orderId)
    if (order.status !== 'paid' || order.amount !== pending.amount_paise || order.currency !== pending.currency) {
      return response.status(409).json({ message: 'The payment is not yet confirmed by Razorpay. Please wait and try again.' })
    }
    const result = await finalizeDeekshaPayment({
      pendingId,
      orderId,
      paymentId,
      verifiedBy: 'Razorpay',
      expectedUserId: request.user?.id ?? null,
    })
    sendPaymentConfirmation(result.submissionId)
    return response.status(result.created ? 201 : 200).json({ submissionId: result.submissionId, status: 'VERIFIED' })
  } catch (error) {
    return next(error)
  }
})

router.post('/deeksha-submissions', authenticateUser, (_request, response) => response.status(410).json({
  message: 'Deeksha registration now requires Razorpay payment. Please use the current Deeksha form.',
}))

router.get('/admin/deeksha-programs', authenticateAdmin, async (_request, response, next) => {
  try {
    const { rows } = await pool.query(`SELECT ${adminProgramColumns} FROM deeksha_programs ORDER BY sort_order ASC, id ASC`)
    response.set('Cache-Control', 'no-store')
    return response.json({ programs: rows })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/deeksha-programs', authenticateAdmin, deekshaImageUpload.single('image'), async (request, response, next) => {
  const fields = cleanProgram(request.body)
  if (!fields) {
    await removeUploadedFile(request.file?.path)
    return response.status(400).json({ message: 'Enter valid Deeksha details in English and Tamil. Complete optional content in both languages or leave both empty.' })
  }
  if (!request.file) return response.status(400).json({ message: 'Choose an image for this Deeksha program.' })

  let convertedImage
  try {
    convertedImage = await convertDeekshaImage(request.file)
    const { rows } = await pool.query(
      `INSERT INTO deeksha_programs
        (title, subtitle, description, meeting_url, benefits, translations, sort_order, is_published,
         file_name, original_name, file_size, fee_amount, non_refundable)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, $8, $9, $10, $11, $12, $13)
       RETURNING ${adminProgramColumns}`,
      [
        fields.title,
        fields.subtitle,
        fields.description,
        fields.meetingUrl,
        JSON.stringify(fields.benefits),
        JSON.stringify(fields.translations),
        fields.sortOrder,
        fields.isPublished,
        convertedImage.fileName,
        request.file.originalname,
        convertedImage.fileSize,
        fields.feeAmount,
        fields.nonRefundable,
      ],
    )
    return response.status(201).json({ program: rows[0] })
  } catch (error) {
    await removeUploadedFile(convertedImage?.outputPath ?? request.file?.path)
    return next(error)
  }
})

router.put('/admin/deeksha-programs/:id', authenticateAdmin, deekshaImageUpload.single('image'), async (request, response, next) => {
  const id = positiveId(request.params.id)
  const fields = cleanProgram(request.body)
  if (!id) {
    await removeUploadedFile(request.file?.path)
    return response.status(400).json({ message: 'Choose a valid Deeksha program.' })
  }
  if (!fields) {
    await removeUploadedFile(request.file?.path)
    return response.status(400).json({ message: 'Enter valid Deeksha details in English and Tamil. Complete optional content in both languages or leave both empty.' })
  }

  let convertedImage
  try {
    const existing = await pool.query(
      'SELECT file_name, original_name, file_size FROM deeksha_programs WHERE id = $1',
      [id],
    )
    if (!existing.rows[0]) {
      await removeUploadedFile(request.file?.path)
      return response.status(404).json({ message: 'Deeksha program not found.' })
    }

    if (request.file) convertedImage = await convertDeekshaImage(request.file)
    const imageDetails = convertedImage
      ? { fileName: convertedImage.fileName, originalName: request.file.originalname, fileSize: convertedImage.fileSize }
      : { fileName: existing.rows[0].file_name, originalName: existing.rows[0].original_name, fileSize: existing.rows[0].file_size }
    const { rows } = await pool.query(
      `UPDATE deeksha_programs
       SET title = $1, subtitle = $2, description = $3, meeting_url = $4, benefits = $5::jsonb,
         translations = $6::jsonb, sort_order = $7, is_published = $8, file_name = $9, original_name = $10, file_size = $11,
         fee_amount = $12, non_refundable = $13, updated_at = NOW()
       WHERE id = $14
       RETURNING ${adminProgramColumns}`,
      [
        fields.title,
        fields.subtitle,
        fields.description,
        fields.meetingUrl,
        JSON.stringify(fields.benefits),
        JSON.stringify(fields.translations),
        fields.sortOrder,
        fields.isPublished,
        imageDetails.fileName,
        imageDetails.originalName,
        imageDetails.fileSize,
        fields.feeAmount,
        fields.nonRefundable,
        id,
      ],
    )
    if (convertedImage && existing.rows[0].file_name) await removeUploadedFile(existing.rows[0].file_name)
    return response.json({ program: rows[0] })
  } catch (error) {
    await removeUploadedFile(convertedImage?.outputPath ?? request.file?.path)
    return next(error)
  }
})

router.delete('/admin/deeksha-programs/:id', authenticateAdmin, async (request, response, next) => {
  const id = positiveId(request.params.id)
  if (!id) return response.status(400).json({ message: 'Choose a valid Deeksha program.' })
  try {
    // Guest registrations have no account enrollment FK to protect purchased programs.
    const { rows } = await pool.query(
      `DELETE FROM deeksha_programs WHERE id = $1 AND seed_key IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM deeksha_submissions
           WHERE user_id IS NULL AND payment_status = 'VERIFIED'
             AND selected_programs @> jsonb_build_array(jsonb_build_object('id', $1::bigint::text))
         )
       RETURNING id, file_name`,
      [id],
    )
    if (!rows[0]) return response.status(409).json({ message: 'Built-in or purchased Deeksha programs can be unpublished or edited, but not deleted.' })
    await removeUploadedFile(rows[0].file_name)
    return response.status(204).end()
  } catch (error) {
    if (error.code === '23503') return response.status(409).json({ message: 'A purchased Deeksha program cannot be deleted. You can hide it instead.' })
    return next(error)
  }
})

router.get('/admin/deeksha-submissions', authenticateAdmin, async (request, response, next) => {
  const search = cleanText(String(request.query.search ?? ''), 120)
  if (search === null) return response.status(400).json({ message: 'Search text is too long.' })
  const values = []
  let whereClause = ''
  if (search) {
    values.push(`%${search}%`)
    whereClause = `WHERE (SELECT registration_code FROM user_accounts WHERE id=deeksha_submissions.user_id) ILIKE $1 OR full_name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1 OR selected_programs::text ILIKE $1
      OR id::text ILIKE $1 OR razorpay_order_id ILIKE $1 OR razorpay_payment_id ILIKE $1`
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, staff_receipt_id AS "staffReceiptId", user_id AS "userId", (SELECT registration_code FROM user_accounts WHERE id=deeksha_submissions.user_id) AS "registrationCode", full_name AS "fullName", email, phone, city, country, message,
        selected_programs AS "selectedPrograms", fee_amount::double precision AS "feeAmount",
        non_refundable AS "nonRefundable", amount_paise AS "amountPaise", currency,
        payment_method AS "paymentMethod", payment_status AS "paymentStatus",
        payment_verified_by AS "paymentVerifiedBy", payment_verified_at AS "paymentVerifiedAt",
        razorpay_order_id AS "razorpayOrderId", razorpay_payment_id AS "razorpayPaymentId",
        whatsapp_confirmation_status AS "whatsappConfirmationStatus",
        whatsapp_confirmation_attempts AS "whatsappConfirmationAttempts",
        whatsapp_confirmation_error AS "whatsappConfirmationError",
        whatsapp_confirmation_sent_at AS "whatsappConfirmationSentAt",
        created_at AS "createdAt"
       FROM deeksha_submissions ${whereClause}
       ORDER BY created_at DESC, id DESC LIMIT 500`,
      values,
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ submissions: rows })
  } catch (error) {
    return next(error)
  }
})

router.use((error, _request, response, next) => {
  if (error instanceof multer.MulterError) {
    const message = error.code === 'LIMIT_FILE_SIZE'
      ? 'Deeksha images must be 10 MB or smaller.'
      : 'Unable to upload the Deeksha image.'
    return response.status(400).json({ message })
  }
  if (error?.message === 'Choose a JPG, PNG or WebP image.') return response.status(400).json({ message: error.message })
  if (error?.message === 'The selected Deeksha image could not be processed.') return response.status(400).json({ message: error.message })
  return next(error)
})

export { router as deekshaRouter }
