import { capturePersonalPayment } from './personalClasses.js'
import { paymentHistory } from '../paymentHistory.js'
import { registerClassLinkRoutes } from './classLinks.js'
import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import { config } from '../config.js'
import { finalizeDeekshaPayment } from '../deekshaPayments.js'
import { guestContact, isGuestOrder, ownsPayment } from '../guestRegistration.js'
import { priceRegistration, registrationQuote } from '../registrationCurrency.js'
import { captureRecordingPayment } from '../recordingPayments.js'
import { pool } from '../db.js'
import { cleanTranslations, legacyValue } from '../localizedContent.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser, optionallyAuthenticateUser } from '../middleware/authenticateUser.js'
import {
  createInvoiceOrder,
  getRazorpayOrder,
  getRazorpayOrderPayments,
  razorpayIsConfigured,
  validCheckoutSignature,
  validWebhookSignature,
} from '../razorpay.js'
import { notifyNewRegistration } from '../realtime.js'
import {
  dispatchDeekshaPaymentWhatsAppConfirmation,
  dispatchPaymentWhatsAppConfirmation,
} from '../paymentWhatsApp.js'

const router = Router()
const PAGE_SIZE = 20
const feedbackMediaTypes = {
  'video/mp4': { type: 'video', extension: '.mp4' },
  'video/webm': { type: 'video', extension: '.webm' },
  'audio/mpeg': { type: 'audio', extension: '.mp3' },
  'audio/mp4': { type: 'audio', extension: '.m4a' },
  'audio/wav': { type: 'audio', extension: '.wav' },
  'audio/x-wav': { type: 'audio', extension: '.wav' },
  'audio/ogg': { type: 'audio', extension: '.ogg' },
  'audio/webm': { type: 'audio', extension: '.weba' },
  'audio/amr': { type: 'audio', extension: '.amr' },
  'audio/x-amr': { type: 'audio', extension: '.amr' },
}

const feedbackMediaUpload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDirectory,
    filename: (_request, file, callback) => {
      callback(null, `feedback-${crypto.randomUUID()}${feedbackMediaTypes[file.mimetype].extension}`)
    },
  }),
  limits: { fileSize: config.maxActivityUploadBytes, files: 1 },
  fileFilter: (_request, file, callback) => {
    const accepted = Boolean(feedbackMediaTypes[file.mimetype])
    callback(accepted ? null : new Error('Upload feedback as an MP4, WebM, MP3, M4A, WAV, OGG or AMR file.'), accepted)
  },
})

const submissionLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many submissions. Please try again later.' },
})

const protectedRegistrationActionLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many password attempts. Please try again later.' },
})

function safeEqual(first, second) {
  const firstBuffer = Buffer.from(String(first))
  const secondBuffer = Buffer.from(String(second))
  return firstBuffer.length === secondBuffer.length && crypto.timingSafeEqual(firstBuffer, secondBuffer)
}

function derivePasswordHash(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error)
      else resolve(derivedKey.toString('hex'))
    })
  })
}

async function adminPasswordIsValid(username, password) {
  const { rows } = await pool.query(
    'SELECT password_hash, password_salt FROM admin_credentials WHERE lower(username) = lower($1)',
    [username],
  )
  if (!rows[0]) {
    return safeEqual(username, config.adminUsername) && safeEqual(password, config.adminPassword)
  }
  const candidateHash = await derivePasswordHash(String(password), rows[0].password_salt)
  return safeEqual(candidateHash, rows[0].password_hash)
}

function textField(value, maxLength) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  return text.length <= maxLength ? text : null
}

function validEmail(value) {
  return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
}

function validPhone(value) {
  const digits = value.replace(/\D/g, '')
  return /^[+\d][\d\s()-]*$/.test(value) && digits.length >= 7 && digits.length <= 15
}

function pageFromQuery(value) {
  const page = Number(value ?? 1)
  return Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : null
}

function validDateFilter(value) {
  if (!value) return ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00.000Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value
}

function feedbackId(value) {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

function publishedFeedbackFields(body) {
  const fullName = textField(body?.fullName, 120)
  const roleOrLocation = textField(body?.roleOrLocation ?? '', 160)
  const translations = cleanTranslations(body?.translations, { message: { maxLength: 2000 } })
  const message = legacyValue(translations, 'message')
  const rating = Number(body?.rating ?? 5)

  if (!fullName || roleOrLocation === null || !translations) return null
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null
  return { fullName, roleOrLocation, message, translations, rating }
}

const publishedFeedbackColumns = `
  id, full_name AS "fullName", role_or_location AS "roleOrLocation",
  rating, message, translations, media_type AS "mediaType",
  CASE WHEN file_name <> '' THEN '/uploads/' || file_name ELSE NULL END AS "mediaUrl",
  original_name AS "originalName", mime_type AS "mimeType", file_size AS "fileSize",
  created_at AS "createdAt", updated_at AS "updatedAt"`

const publicFeedbackColumns = `
  id, full_name AS "fullName", role_or_location AS "roleOrLocation",
  rating, message, translations, media_type AS "mediaType", mime_type AS "mimeType",
  CASE WHEN file_name <> '' THEN '/uploads/' || file_name ELSE NULL END AS "mediaUrl",
  created_at AS "createdAt", updated_at AS "updatedAt"`

async function validFeedbackMedia(file) {
  const handle = await fs.open(file.path, 'r')
  try {
    const header = Buffer.alloc(16)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (file.mimetype === 'video/mp4' || file.mimetype === 'audio/mp4') {
      return bytesRead >= 12 && header.toString('ascii', 4, 8) === 'ftyp'
    }
    if (file.mimetype === 'video/webm' || file.mimetype === 'audio/webm') {
      return bytesRead >= 4 && header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
    }
    if (file.mimetype === 'audio/mpeg') {
      return bytesRead >= 3 && (header.toString('ascii', 0, 3) === 'ID3' || (header[0] === 0xff && (header[1] & 0xe0) === 0xe0))
    }
    if (file.mimetype === 'audio/wav' || file.mimetype === 'audio/x-wav') {
      return bytesRead >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WAVE'
    }
    if (file.mimetype === 'audio/amr' || file.mimetype === 'audio/x-amr') {
      return bytesRead >= 6 && (header.toString('ascii', 0, 6) === '#!AMR\n' || header.toString('ascii', 0, 8) === '#!AMR-WB')
    }
    return file.mimetype === 'audio/ogg' && bytesRead >= 4 && header.toString('ascii', 0, 4) === 'OggS'
  } finally {
    await handle.close()
  }
}

function runAudioConversion(inputPath, outputPath) {
  return new Promise((resolve, reject) => {
    const process = spawn('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-y', '-i', inputPath,
      '-map_metadata', '-1', '-vn', '-codec:a', 'libmp3lame', '-q:a', '4', outputPath,
    ], { stdio: ['ignore', 'ignore', 'pipe'] })
    let errorOutput = ''
    process.stderr.on('data', (chunk) => {
      errorOutput = `${errorOutput}${chunk}`.slice(-2000)
    })
    process.once('error', (error) => reject(error))
    process.once('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(errorOutput.trim() || 'Audio conversion failed.'))
    })
  })
}

async function browserCompatibleFeedbackMedia(file) {
  const media = feedbackMediaTypes[file.mimetype]
  if (media.type !== 'audio') {
    return {
      type: media.type,
      fileName: file.filename,
      originalName: file.originalname,
      mimeType: file.mimetype,
      fileSize: file.size,
      outputPath: file.path,
    }
  }

  const fileName = `feedback-${crypto.randomUUID()}.mp3`
  const outputPath = path.join(config.uploadDirectory, fileName)
  try {
    await runAudioConversion(file.path, outputPath)
    const fileSize = (await fs.stat(outputPath)).size
    await fs.unlink(file.path).catch(() => undefined)
    return {
      type: 'audio',
      fileName,
      originalName: file.originalname,
      mimeType: 'audio/mpeg',
      fileSize,
      outputPath,
    }
  } catch (error) {
    await fs.unlink(file.path).catch(() => undefined)
    await fs.unlink(outputPath).catch(() => undefined)
    throw Object.assign(new Error('The voice note could not be converted for browser playback. Please try another audio file.'), { cause: error, statusCode: 400 })
  }
}

export async function normalizePublishedFeedbackAudio() {
  const { rows } = await pool.query(
    `SELECT id, file_name, original_name
     FROM published_feedback
     WHERE media_type = 'audio' AND mime_type <> 'audio/mpeg' AND file_name <> ''`,
  )
  for (const item of rows) {
    const inputPath = path.join(config.uploadDirectory, item.file_name)
    const fileName = `feedback-${crypto.randomUUID()}.mp3`
    const outputPath = path.join(config.uploadDirectory, fileName)
    try {
      await fs.access(inputPath)
      await runAudioConversion(inputPath, outputPath)
      const fileSize = (await fs.stat(outputPath)).size
      const updateResult = await pool.query(
        `UPDATE published_feedback
         SET file_name = $1, mime_type = 'audio/mpeg', file_size = $2, updated_at = NOW()
         WHERE id = $3 AND file_name = $4`,
        [fileName, fileSize, item.id, item.file_name],
      )
      if (updateResult.rowCount === 1) await fs.unlink(inputPath).catch(() => undefined)
      else await fs.unlink(outputPath).catch(() => undefined)
    } catch (error) {
      await fs.unlink(outputPath).catch(() => undefined)
      console.error(`Unable to convert feedback audio ${item.id} (${item.original_name}):`, error.message)
    }
  }
}

function requestError(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode })
}

export async function registrationPaymentFields(request) {
  const guest = isGuestOrder(request) ? guestContact(request.body) : null
  let account = null
  if (request.user?.id) {
    const accountResult = await pool.query('SELECT full_name, email, COALESCE(whatsapp_number, phone) AS phone FROM user_accounts WHERE id = $1', [request.user.id])
    account = accountResult.rows[0]
  }

  const payerName = guest?.fullName ?? (account?.full_name || textField(request.body?.fullName, 120))
  const email = guest?.email ?? (account?.email || textField(request.body?.email, 254))
  const phone = guest?.phone ?? (account?.phone ? `+${account.phone}` : textField(request.body?.phone, 30))
  const attendeeRelation = String(request.body?.attendeeRelation ?? 'SELF').toUpperCase()
  const fullName = attendeeRelation === 'SELF' ? payerName : textField(request.body?.attendeeName, 120)
  const attendeePhone = attendeeRelation === 'SELF' ? phone : textField(request.body?.attendeePhone ?? '', 30)
  const city = guest?.city ?? textField(request.body?.city, 80)
  const country = guest?.country ?? String(request.body?.country ?? '').trim().toUpperCase()
  const message = textField(request.body?.message ?? '', 100)
  const classId = Number(request.body?.classId)

  if (!payerName || !fullName || !phone || !city || message === null || attendeePhone === null || !/^[A-Z]{2}$/.test(country)) {
    throw requestError('Complete the required fields and keep the optional purpose under 100 characters.')
  }
  if (!['SELF', 'FATHER', 'MOTHER', 'SPOUSE', 'CHILD', 'OTHER'].includes(attendeeRelation)) throw requestError('Choose a valid attendee relationship.')
  if (attendeeRelation !== 'SELF' && !request.user?.id) throw requestError('Sign in to register a family member.', 401)
  if (!guest && (!email || !validEmail(email))) throw requestError('Enter a valid email address.')
  if (!validPhone(phone)) throw requestError('Enter a valid phone or WhatsApp number.')
  if (attendeePhone && !validPhone(attendeePhone)) throw requestError('Enter a valid attendee phone number or leave it blank.')
  if (!Number.isSafeInteger(classId) || classId <= 0) throw requestError('Choose a valid upcoming class.')
  if (request.body?.consent !== true) throw requestError('Please agree to be contacted about online classes.')

  const classResult = await pool.query(
    'SELECT title, fee_amount, non_refundable FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL',
    [classId],
  )
  const upcomingClass = classResult.rows[0]
  if (!upcomingClass) throw requestError('The selected class is no longer available.')
  const { currency, amountPaise, feeAmount } = await priceRegistration([upcomingClass.fee_amount], country, request.body)

  return {
    userId: request.user?.id ?? null,
    payerName,
    fullName,
    attendeeRelation,
    attendeePhone,
    email,
    phone,
    city,
    country,
    message,
    classId,
    classTitle: upcomingClass.title,
    feeAmount,
    currency,
    nonRefundable: upcomingClass.non_refundable,
    amountPaise,
  }
}

export async function hasCompletedClassPayment({ userId, email, phone, classId, fullName, attendeeRelation }, db = pool) {
  const phoneDigits = String(phone ?? '').replace(/\D/g, '')
  const { rows } = await db.query(
    `SELECT id
       FROM class_registrations
      WHERE class_id = $1
        AND payment_status IN ('VERIFIED', 'APPROVED')
        AND (
          ($6 = 'SELF' AND attendee_relation = 'SELF'
            AND (($2::bigint IS NOT NULL AND user_id = $2)
              OR lower(email) = lower(NULLIF($3, ''))
              OR regexp_replace(phone, '[^0-9]', '', 'g') = $4))
          OR ($6 <> 'SELF' AND $2::bigint IS NOT NULL AND user_id = $2
            AND lower(btrim(full_name)) = lower(btrim($5)) AND attendee_relation = $6)
        )
      LIMIT 1`,
    [classId, userId, email, phoneDigits, fullName, attendeeRelation],
  )
  return Boolean(rows[0])
}

async function finalizeRazorpayRegistration({ pendingId, orderId, paymentId, verifiedBy, expectedUserId = undefined }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const pendingResult = await client.query(
      `SELECT * FROM class_registration_payment_orders
       WHERE id = $1 FOR UPDATE`,
      [pendingId],
    )
    const pending = pendingResult.rows[0]
    if (!pending) throw requestError('Payment registration request not found.', 404)
    if (expectedUserId !== undefined && String(pending.user_id ?? '') !== String(expectedUserId ?? '')) {
      throw requestError('This payment does not belong to your account.', 403)
    }
    if (pending.razorpay_order_id !== orderId) throw requestError('Razorpay order details do not match.', 400)

    if (pending.status === 'VERIFIED' && pending.registration_id) {
      await client.query('COMMIT')
      void dispatchPaymentWhatsAppConfirmation(pending.registration_id).catch((error) => {
        console.error(`Payment WhatsApp confirmation failed for registration ${pending.registration_id}:`, error.message)
      })
      return { registrationId: String(pending.registration_id), created: false }
    }
    if (pending.status !== 'CREATED') throw requestError('This payment request is no longer active.', 409)

    const registrationResult = await client.query(
      `INSERT INTO class_registrations
        (full_name, email, phone, city, country, message, class_id, class_title,
         fee_amount, non_refundable, payment_method, payment_screenshot_file_name,
         payment_status, payment_verified_by, payment_verified_at,
         payment_status_updated_by, payment_status_updated_at, user_id, currency,
         razorpay_order_id, razorpay_payment_id, whatsapp_confirmation_status,
         payer_name, attendee_relation, attendee_phone)
       VALUES
        ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'RAZORPAY', '',
         'VERIFIED', $11, NOW(), $11, NOW(), $12, $13, $14, $15, 'PENDING',
         $16, $17, $18)
       RETURNING id, full_name AS "fullName", class_title AS "classTitle",
         payment_status AS "paymentStatus", created_at AS "createdAt"`,
      [
        pending.full_name, pending.email, pending.phone, pending.city, pending.country,
        pending.message, pending.class_id, pending.class_title, pending.fee_amount,
        pending.non_refundable, verifiedBy, pending.user_id, pending.currency, orderId, paymentId,
        pending.payer_name, pending.attendee_relation, pending.attendee_phone,
      ],
    )
    const registration = registrationResult.rows[0]
    await client.query(
      `UPDATE class_registration_payment_orders
       SET status = 'VERIFIED', razorpay_payment_id = $1, registration_id = $2, verified_at = NOW()
       WHERE id = $3`,
      [paymentId, registration.id, pending.id],
    )
    await client.query('COMMIT')
    notifyNewRegistration(registration)
    void dispatchPaymentWhatsAppConfirmation(registration.id).catch((error) => {
      console.error(`Payment WhatsApp confirmation failed for registration ${registration.id}:`, error.message)
    })
    return { registrationId: String(registration.id), created: true }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

router.get('/registration-currency', async (request, response) => {
  const country = String(request.query.country ?? '').toUpperCase()
  if (!/^[A-Z]{2}$/.test(country)) return response.status(400).json({ message: 'Select a country.' })
  response.set('Cache-Control', 'no-store')
  response.json(await registrationQuote(country))
})

async function newClassOrder(client, values) {
  const pendingId = crypto.randomUUID()
  const order = await createInvoiceOrder({
    amount: values.amountPaise,
    currency: values.currency,
    title: values.classTitle,
    customer: { name: values.payerName || values.fullName, email: values.email, phone: values.phone },
    receipt: `class_${pendingId.replaceAll('-', '').slice(0, 24)}`,
    notes: {
      pending_registration_id: pendingId,
      class_id: String(values.classId),
      user_id: values.userId ? String(values.userId) : 'guest',
    },
  })
  if (!order?.id || order.amount !== values.amountPaise || order.currency !== values.currency) {
    throw requestError('Razorpay returned an invalid order. Please try again.', 502)
  }

  await client.query(
    `INSERT INTO class_registration_payment_orders
      (id, user_id, full_name, email, phone, city, country, message, class_id,
       class_title, fee_amount, non_refundable, amount_paise, currency, razorpay_order_id,
       payer_name, attendee_relation, attendee_phone, invoice_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [
      pendingId, values.userId, values.fullName, values.email, values.phone,
      values.city, values.country, values.message, values.classId, values.classTitle,
      values.feeAmount, values.nonRefundable, values.amountPaise, values.currency, order.id,
      values.payerName, values.attendeeRelation, values.attendeePhone, order.invoiceId,
    ],
  )
  return { pendingId, orderId: order.id, created: true }
}

async function pendingClassOrder(client, values, body) {
  const { userId, classId, attendeeRelation, fullName, phone } = values
  // A guest's phone alone is never proof of ownership of an earlier checkout.
  const guest = !userId && body.guest === true
  if (!userId && (!guest || !body.pendingRegistrationId || !body.razorpayOrderId)) return
  const identity = userId
    ? `user_id = $2 AND attendee_relation = $3
       AND ($3 = 'SELF' OR lower(btrim(full_name)) = lower(btrim($4)))`
    : `user_id IS NULL AND email = '' AND phone = $2 AND id::text = $3 AND razorpay_order_id = $4`
  const { rows } = await client.query(
    `SELECT id, user_id, razorpay_order_id, amount_paise, currency FROM class_registration_payment_orders
     WHERE class_id = $1 AND status = 'CREATED' AND ${identity}
     ORDER BY created_at DESC, id DESC LIMIT 1 FOR UPDATE`,
    userId ? [classId, userId, attendeeRelation, fullName] : [classId, phone, body.pendingRegistrationId, body.razorpayOrderId],
  )
  return rows[0]
}

async function checkGatewayOrder(pending) {
  const order = await getRazorpayOrder(pending.razorpay_order_id)
  const matches = item => item.amount === pending.amount_paise && item.currency === pending.currency
  if (order.id !== pending.razorpay_order_id || !matches(order)) throw requestError('Payment order details do not match.', 409)
  if (order.status === 'created') return { gatewayStatus: order.status }
  const payments = await getRazorpayOrderPayments(order.id)
  if (!Array.isArray(payments.items)) throw requestError('Unable to check your last payment. Please try again.', 502)
  const attempts = payments.items.filter(item => item.order_id === order.id)
  const captured = attempts.find(item => item.status === 'captured' && item.id && matches(item))
  if (order.status === 'paid' && captured) return { gatewayStatus: 'paid', paymentId: captured.id }
  if (order.status === 'attempted' && attempts.length && attempts.every(item => item.status === 'failed')) {
    return { gatewayStatus: 'attempted' }
  }
  throw requestError('Your previous payment is being confirmed. Please check its status before paying again.', 409)
}

async function prepareClassCheckout(values, body) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // Serialize retries across tabs, devices and API workers, including the first order.
    if (values.userId) {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
        [`class-checkout:${values.classId}:${values.userId}`])
    }
    const pending = await pendingClassOrder(client, values, body)
    if (await hasCompletedClassPayment(values, client)) {
      throw Object.assign(requestError('This attendee is already registered for the selected class.', 409), { code: 'ALREADY_REGISTERED' })
    }
    let checkout
    if (pending) {
      const { paymentId } = await checkGatewayOrder(pending)
      if (paymentId) {
        checkout = { pendingId: pending.id, orderId: pending.razorpay_order_id, paymentId }
      } else if (pending.amount_paise === values.amountPaise && pending.currency === values.currency) {
        // Keep the checkout reference but use the latest validated attendee details.
        await client.query(
          `UPDATE class_registration_payment_orders SET full_name=$2, email=$3, phone=$4, city=$5,
            country=$6, message=$7, class_title=$8, non_refundable=$9, payer_name=$10, attendee_phone=$11
           WHERE id=$1`,
          [pending.id, values.fullName, values.email, values.phone, values.city, values.country, values.message,
            values.classTitle, values.nonRefundable, values.payerName, values.attendeePhone],
        )
        checkout = { pendingId: pending.id, orderId: pending.razorpay_order_id, created: false }
      }
    }
    checkout ??= await newClassOrder(client, values)
    await client.query('COMMIT')
    return checkout
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

router.post('/registrations/payment-order', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  try {
    if (!razorpayIsConfigured()) throw requestError('Razorpay payment is not configured. Please contact the administrator.', 503)
    const values = await registrationPaymentFields(request)
    const checkout = await prepareClassCheckout(values, request.body)
    response.set('Cache-Control', 'private, no-store')
    if (checkout.paymentId) {
      const result = await finalizeRazorpayRegistration({
        ...checkout, expectedUserId: values.userId, verifiedBy: 'Razorpay recovery',
      })
      return response.json({ status: 'VERIFIED', registrationId: result.registrationId })
    }
    return response.status(checkout.created ? 201 : 200).json({
      pendingRegistrationId: checkout.pendingId,
      keyId: config.razorpayKeyId,
      orderId: checkout.orderId,
      amount: values.amountPaise,
      currency: values.currency,
      organizationName: 'Brahmam Foundation',
      classTitle: values.classTitle,
      prefill: values.email ? { name: values.payerName, email: values.email, contact: values.phone } : { contact: values.phone },
    })
  } catch (error) {
    if (error.code === 'ALREADY_REGISTERED') return response.status(409).json({ code: error.code, message: error.message })
    return next(error)
  }
})

function ownsClassPayment(request, pending) {
  // Only the previous anonymous form collected an email without an account.
  if (pending?.user_id === null && pending.email) return !request.user?.id && !request.body?.guest
  return ownsPayment(request, pending)
}

router.post('/registrations/payment-status', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  try {
    const pendingId = String(request.body?.pendingRegistrationId ?? '')
    const email = String(request.body?.email ?? '').trim().toLowerCase()
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pendingId)) return response.status(400).json({ message: 'Invalid payment reference.' })
    const { rows } = await pool.query(
      `SELECT id, user_id, email, amount_paise, currency, status, registration_id, razorpay_order_id
       FROM class_registration_payment_orders WHERE id = $1`, [pendingId],
    )
    const pending = rows[0]
    if (!ownsClassPayment(request, pending) || pending.email.toLowerCase() !== email) {
      return response.status(404).json({ message: 'Payment reference not found.' })
    }
    if (pending.status === 'VERIFIED') return response.json({ status: 'VERIFIED', registrationId: String(pending.registration_id) })
    const { gatewayStatus, paymentId } = await checkGatewayOrder(pending)
    if (paymentId) {
      const result = await finalizeRazorpayRegistration({
        pendingId, orderId: pending.razorpay_order_id, paymentId, verifiedBy: 'Razorpay recovery', expectedUserId: pending.user_id,
      })
      return response.json({ status: 'VERIFIED', registrationId: result.registrationId })
    }
    return response.json({ status: 'PENDING', gatewayStatus })
  } catch (error) { return next(error) }
})

router.post('/registrations/payment-verify', optionallyAuthenticateUser, submissionLimiter, async (request, response, next) => {
  const pendingId = String(request.body?.pendingRegistrationId ?? '')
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
      `SELECT user_id, email, amount_paise, currency, razorpay_order_id, status, registration_id
       FROM class_registration_payment_orders WHERE id = $1`,
      [pendingId],
    )
    const pending = pendingResult.rows[0]
    if (!pending) return response.status(404).json({ message: 'Payment registration request not found.' })
    if (!ownsClassPayment(request, pending)) {
      return response.status(403).json({ message: 'This payment belongs to another account.' })
    }
    if (pending.razorpay_order_id !== orderId || !validCheckoutSignature({ orderId, paymentId, signature })) {
      return response.status(400).json({ message: 'Razorpay payment verification failed.' })
    }
    if (pending.status === 'VERIFIED' && pending.registration_id) {
      return response.json({ registrationId: String(pending.registration_id), status: 'VERIFIED' })
    }

    const order = await getRazorpayOrder(orderId)
    if (order.status !== 'paid' || order.amount !== pending.amount_paise || order.currency !== pending.currency) {
      return response.status(409).json({ message: 'The payment is not yet confirmed by Razorpay. Please wait and try again.' })
    }
    const result = await finalizeRazorpayRegistration({
      pendingId,
      orderId,
      paymentId,
      verifiedBy: 'Razorpay',
      expectedUserId: request.user?.id ?? null,
    })
    return response.status(result.created ? 201 : 200).json({ registrationId: result.registrationId, status: 'VERIFIED' })
  } catch (error) {
    return next(error)
  }
})

router.post('/razorpay/webhook', async (request, response, next) => {
  const signature = String(request.get('x-razorpay-signature') ?? '')
  if (!config.razorpayWebhookSecret) return response.status(503).json({ message: 'Razorpay webhook is not configured.' })
  if (!validWebhookSignature(request.rawBody, signature)) return response.status(401).json({ message: 'Invalid webhook signature.' })

  try {
    if (request.body?.event !== 'order.paid') return response.status(200).json({ ok: true })
    const order = request.body?.payload?.order?.entity
    const payment = request.body?.payload?.payment?.entity
    if (!order?.id || !payment?.id || order.status !== 'paid' || payment.status !== 'captured'
        || payment.order_id !== order.id || payment.amount !== order.amount || payment.currency !== order.currency) {
      return response.status(200).json({ ok: true })
    }
    const pendingResult = await pool.query(
      `SELECT id, amount_paise, currency FROM class_registration_payment_orders
       WHERE razorpay_order_id = $1`,
      [order.id],
    )
    const pending = pendingResult.rows[0]
    if (pending) {
      if (order.amount !== pending.amount_paise || order.currency !== pending.currency) {
        return response.status(200).json({ ok: true })
      }
      await finalizeRazorpayRegistration({
        pendingId: pending.id,
        orderId: order.id,
        paymentId: payment.id,
        verifiedBy: 'Razorpay webhook',
      })
      return response.status(200).json({ ok: true })
    }

    if (await capturePersonalPayment(payment)) return response.json({ ok: true })
    if (await captureRecordingPayment(pool, payment)) return response.json({ ok: true })
    const deekshaPendingResult = await pool.query(
      `SELECT id, amount_paise, currency FROM deeksha_payment_orders
       WHERE razorpay_order_id = $1`,
      [order.id],
    )
    const deekshaPending = deekshaPendingResult.rows[0]
    if (!deekshaPending || order.amount !== deekshaPending.amount_paise || order.currency !== deekshaPending.currency) {
      return response.status(200).json({ ok: true })
    }
    const result = await finalizeDeekshaPayment({
      pendingId: deekshaPending.id,
      orderId: order.id,
      paymentId: payment.id,
      verifiedBy: 'Razorpay webhook',
    })
    void dispatchDeekshaPaymentWhatsAppConfirmation(result.submissionId).catch((error) => {
      console.error(`Payment WhatsApp confirmation failed for Deeksha submission ${result.submissionId}:`, error.message)
    })
    return response.status(200).json({ ok: true })
  } catch (error) {
    if (error.code === '23505' || error.statusCode === 409) return response.status(200).json({ ok: true })
    return next(error)
  }
})

router.post('/registrations', authenticateUser, (_request, response) => response.status(410).json({
  message: 'Online class registration now requires Razorpay payment. Please use the current registration form.',
}))

router.get('/admin/registrations/:id/payment-screenshot', authenticateAdmin, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  if (!id) return response.status(400).json({ message: 'Choose a valid registration.' })

  try {
    const { rows } = await pool.query(
      'SELECT payment_screenshot_file_name FROM class_registrations WHERE id = $1',
      [id],
    )
    const fileName = rows[0]?.payment_screenshot_file_name
    if (!fileName) return response.status(404).json({ message: 'Payment screenshot not found.' })
    response.set('Cache-Control', 'private, no-store')
    return response.sendFile(path.join(config.registrationPaymentDirectory, fileName))
  } catch (error) {
    return next(error)
  }
})

router.get('/feedback', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${publicFeedbackColumns}
       FROM published_feedback ORDER BY created_at DESC, id DESC`,
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ feedback: rows })
  } catch (error) {
    return next(error)
  }
})

function registrationFilters(query) {
  const search = textField(String(query.search ?? ''), 120)
  const classId = String(query.classId ?? '')
  if (classId && classId !== 'general' && !/^[1-9]\d{0,17}$/.test(classId)) {
    throw requestError('Choose a valid class.')
  }
  const paymentStatus = String(query.paymentStatus ?? '').trim().toUpperCase()
  const dateFrom = validDateFilter(String(query.dateFrom ?? '').trim())
  const dateTo = validDateFilter(String(query.dateTo ?? '').trim())
  if (search === null) throw requestError('Search text is too long.')
  if (dateFrom === null || dateTo === null || (dateFrom && dateTo && dateFrom > dateTo)) {
    throw requestError('Choose a valid registration date range.')
  }
  if (paymentStatus && !['REGISTERED', 'APPROVED', 'PENDING', 'VERIFIED'].includes(paymentStatus)) {
    throw requestError('Choose a valid registration status.')
  }

  const values = []
  const filters = []
  if (search) {
    const registrationIdSearch = /^#(\d+)$/.exec(search)
    if (registrationIdSearch) {
      values.push(registrationIdSearch[1])
      filters.push(`id::numeric = $${values.length}::numeric`)
    } else {
      values.push(`%${search}%`)
      const parameter = `$${values.length}`
      filters.push(`(
        (SELECT registration_code FROM user_accounts WHERE id=class_registrations.user_id) ILIKE ${parameter} OR full_name ILIKE ${parameter} OR payer_name ILIKE ${parameter} OR attendee_phone ILIKE ${parameter}
        OR email ILIKE ${parameter} OR phone ILIKE ${parameter}
        OR class_title ILIKE ${parameter} OR payment_method ILIKE ${parameter}
        OR payment_status ILIKE ${parameter} OR razorpay_order_id ILIKE ${parameter}
        OR razorpay_payment_id ILIKE ${parameter}
      )`)
    }
  }
  if (classId === 'general') {
    filters.push('class_id IS NULL')
  } else if (classId) {
    values.push(classId)
    filters.push(`class_id = $${values.length}`)
  }
  if (paymentStatus) {
    values.push(paymentStatus)
    filters.push(`payment_status = $${values.length}`)
  }
  if (dateFrom) {
    values.push(dateFrom)
    filters.push(`created_at >= ($${values.length}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`)
  }
  if (dateTo) {
    values.push(dateTo)
    filters.push(`created_at < (($${values.length}::date + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata')`)
  }
  const whereClause = filters.length ? `WHERE ${filters.join(' AND ')}` : ''
  return { whereClause, values, classId }
}

registerClassLinkRoutes(router, registrationFilters)

router.get('/admin/payments', authenticateAdmin, async (req, res) => {
  const { page, dateFrom, dateTo } = req.query
  const result = await paymentHistory(req.query, pageFromQuery(page),
    validDateFilter(String(dateFrom ?? '')), validDateFilter(String(dateTo ?? '')))
  res.set('Cache-Control', 'no-store').json(result)
})

router.get('/admin/registrations', authenticateAdmin, async (request, response, next) => {
  const page = pageFromQuery(request.query.page)
  const sortBy = String(request.query.sortBy ?? 'createdAt')
  const sortDirection = String(request.query.sortDirection ?? 'desc').toLowerCase()
  const sortColumns = { createdAt: 'created_at', fullName: 'full_name', paymentStatus: 'payment_status', classTitle: 'class_title' }
  if (!page) return response.status(400).json({ message: 'Choose a valid page number.' })
  if (!Object.hasOwn(sortColumns, sortBy) || !['asc', 'desc'].includes(sortDirection)) {
    return response.status(400).json({ message: 'Choose a valid table sort.' })
  }
  try {
    const { whereClause, values } = registrationFilters(request.query)
    const orderColumn = sortColumns[sortBy]
    const orderDirection = sortDirection.toUpperCase()
    const limitParameter = values.length + 1
    const offsetParameter = values.length + 2
    const [items, count, classes] = await Promise.all([
      pool.query(
        `SELECT id, staff_receipt_id AS "staffReceiptId", user_id AS "userId", (SELECT registration_code FROM user_accounts WHERE id=class_registrations.user_id) AS "registrationCode", full_name AS "fullName", payer_name AS "payerName",
          attendee_relation AS "attendeeRelation", attendee_phone AS "attendeePhone", email, phone, city, country, message,
          class_id AS "classId", class_title AS "classTitle", fee_amount AS "feeAmount", currency,
          non_refundable AS "nonRefundable", payment_method AS "paymentMethod",
          razorpay_order_id AS "razorpayOrderId", razorpay_payment_id AS "razorpayPaymentId",
          payment_status AS "paymentStatus", payment_screenshot_file_name <> '' AS "hasPaymentScreenshot",
          payment_verified_by AS "paymentVerifiedBy", payment_verified_at AS "paymentVerifiedAt",
          payment_status_updated_by AS "paymentStatusUpdatedBy", payment_status_updated_at AS "paymentStatusUpdatedAt",
          created_at AS "createdAt",
          (SELECT json_build_object('status', m.status, 'updatedAt', m.updated_at, 'error', m.error,
                    'recipient', m.recipient, 'date', m.class_date, 'time', m.class_time)
           FROM class_link_messages m WHERE m.registration_id = class_registrations.id
           ORDER BY m.created_at DESC LIMIT 1) AS "classLink"
         FROM class_registrations ${whereClause}
         ORDER BY ${orderColumn} ${orderDirection}, id ${orderDirection}
         LIMIT $${limitParameter} OFFSET $${offsetParameter}`,
        [...values, PAGE_SIZE, (page - 1) * PAGE_SIZE],
      ),
      pool.query(`SELECT COUNT(*)::integer AS total FROM class_registrations ${whereClause}`, values),
      pool.query(`
        SELECT class_id AS id, class_title AS title FROM (
          SELECT DISTINCT ON (class_id) class_id, class_title
          FROM class_registrations
          ORDER BY class_id, created_at DESC, id DESC
        ) latest
        ORDER BY class_title, class_id
      `),
    ])
    response.set('Cache-Control', 'no-store')
    return response.json({ registrations: items.rows, classes: classes.rows, page, pageSize: PAGE_SIZE, total: count.rows[0].total })
  } catch (error) {
    return next(error)
  }
})

router.patch('/admin/registrations/:id/approve', authenticateAdmin, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  if (!id) return response.status(400).json({ message: 'Choose a valid registration.' })

  try {
    const { rows } = await pool.query(
      `UPDATE class_registrations
       SET payment_status = 'APPROVED', payment_status_updated_by = $1, payment_status_updated_at = NOW()
       WHERE id = $2 AND payment_status = 'REGISTERED' AND payment_screenshot_file_name = ''
       RETURNING id, payment_status AS "paymentStatus",
         payment_status_updated_by AS "paymentStatusUpdatedBy", payment_status_updated_at AS "paymentStatusUpdatedAt"`,
      [request.admin.username, id],
    )
    if (!rows[0]) return response.status(409).json({ message: 'Only a received registration without a payment proof can be approved.' })
    return response.json({ registration: rows[0] })
  } catch (error) {
    return next(error)
  }
})

router.patch('/admin/registrations/:id/verify-payment', authenticateAdmin, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  if (!id) return response.status(400).json({ message: 'Choose a valid registration.' })

  try {
    const { rows } = await pool.query(
      `UPDATE class_registrations
       SET payment_status = 'VERIFIED', payment_verified_by = $1, payment_verified_at = NOW(),
         payment_status_updated_by = $1, payment_status_updated_at = NOW()
       WHERE id = $2 AND payment_status = 'PENDING' AND payment_screenshot_file_name <> ''
       RETURNING id, payment_status AS "paymentStatus",
         payment_verified_by AS "paymentVerifiedBy", payment_verified_at AS "paymentVerifiedAt",
         payment_status_updated_by AS "paymentStatusUpdatedBy", payment_status_updated_at AS "paymentStatusUpdatedAt"`,
      [request.admin.username, id],
    )
    if (!rows[0]) {
      const existing = await pool.query('SELECT payment_status FROM class_registrations WHERE id = $1', [id])
      if (!existing.rows[0]) return response.status(404).json({ message: 'Registration not found.' })
      if (existing.rows[0].payment_status === 'VERIFIED') {
        return response.status(409).json({ message: 'This payment has already been verified.' })
      }
      return response.status(400).json({ message: 'A pending payment screenshot is required before verification.' })
    }
    return response.json({ registration: rows[0] })
  } catch (error) {
    return next(error)
  }
})

router.patch('/admin/registrations/:id/undo-verification', authenticateAdmin, protectedRegistrationActionLimiter, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  const password = typeof request.body?.password === 'string' ? request.body.password : ''
  if (!id) return response.status(400).json({ message: 'Choose a valid registration.' })
  if (!password || password.length > 256) return response.status(400).json({ message: 'Enter your admin password.' })

  try {
    const passwordIsValid = await adminPasswordIsValid(request.admin.username, password)
    if (!passwordIsValid) return response.status(403).json({ message: 'The admin password is incorrect.' })

    const { rows } = await pool.query(
      `UPDATE class_registrations
       SET payment_status = CASE WHEN payment_status = 'APPROVED' THEN 'REGISTERED' ELSE 'PENDING' END,
         payment_verified_by = NULL, payment_verified_at = NULL,
         payment_status_updated_by = $1, payment_status_updated_at = NOW()
       WHERE id = $2 AND (
         (payment_status = 'VERIFIED' AND payment_screenshot_file_name <> '') OR
         (payment_status = 'APPROVED' AND payment_screenshot_file_name = '')
       )
       RETURNING id, payment_status AS "paymentStatus",
         payment_verified_by AS "paymentVerifiedBy", payment_verified_at AS "paymentVerifiedAt",
         payment_status_updated_by AS "paymentStatusUpdatedBy", payment_status_updated_at AS "paymentStatusUpdatedAt"`,
      [request.admin.username, id],
    )
    if (!rows[0]) {
      const existing = await pool.query('SELECT payment_status FROM class_registrations WHERE id = $1', [id])
      if (!existing.rows[0]) return response.status(404).json({ message: 'Registration not found.' })
      return response.status(409).json({ message: 'Only an approved registration or verified payment can be undone.' })
    }
    return response.json({ registration: rows[0] })
  } catch (error) {
    return next(error)
  }
})

router.delete('/admin/registrations/:id', authenticateAdmin, protectedRegistrationActionLimiter, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  const password = typeof request.body?.password === 'string' ? request.body.password : ''
  if (!id) return response.status(400).json({ message: 'Choose a valid registration.' })
  if (!password || password.length > 256) return response.status(400).json({ message: 'Enter your admin password.' })

  try {
    const passwordIsValid = await adminPasswordIsValid(request.admin.username, password)
    if (!passwordIsValid) return response.status(403).json({ message: 'The admin password is incorrect.' })

    const { rows } = await pool.query(
      `DELETE FROM class_registrations
       WHERE id = $1
       RETURNING payment_screenshot_file_name AS "paymentScreenshotFileName"`,
      [id],
    )
    if (!rows[0]) return response.status(404).json({ message: 'Registration not found.' })

    const fileName = rows[0].paymentScreenshotFileName
    if (fileName) {
      await fs.unlink(path.join(config.registrationPaymentDirectory, fileName)).catch(() => undefined)
    }
    return response.status(204).end()
  } catch (error) {
    return next(error)
  }
})

router.get('/admin/feedback', authenticateAdmin, async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT ${publishedFeedbackColumns}
       FROM published_feedback ORDER BY created_at DESC, id DESC`,
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ feedback: rows })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/feedback', authenticateAdmin, feedbackMediaUpload.single('media'), async (request, response, next) => {
  const fields = publishedFeedbackFields(request.body)
  const file = request.file
  if (!fields) {
    if (file) await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter a name and a rating from 1 to 5.' })
  }
  if (!file) return response.status(400).json({ message: 'Choose an audio or video feedback file.' })
  if (!(await validFeedbackMedia(file))) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'The selected feedback file is not a valid supported audio or video file.' })
  }

  let processedMedia
  try {
    processedMedia = await browserCompatibleFeedbackMedia(file)
    const { rows } = await pool.query(
      `INSERT INTO published_feedback
        (full_name, role_or_location, rating, message, translations, media_type, file_name, original_name, mime_type, file_size)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
       RETURNING ${publishedFeedbackColumns}`,
      [
        fields.fullName,
        fields.roleOrLocation,
        fields.rating,
        fields.message,
        JSON.stringify(fields.translations),
        processedMedia.type,
        processedMedia.fileName,
        processedMedia.originalName,
        processedMedia.mimeType,
        processedMedia.fileSize,
      ],
    )
    return response.status(201).json({ feedback: rows[0] })
  } catch (error) {
    await fs.unlink(processedMedia?.outputPath ?? file.path).catch(() => undefined)
    return next(error)
  }
})

router.put('/admin/feedback/:id', authenticateAdmin, feedbackMediaUpload.single('media'), async (request, response, next) => {
  const id = feedbackId(request.params.id)
  const fields = publishedFeedbackFields(request.body)
  const file = request.file
  if (!id) {
    if (file) await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Choose a valid feedback entry.' })
  }
  if (!fields) {
    if (file) await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter a name and a rating from 1 to 5.' })
  }
  if (file && !(await validFeedbackMedia(file))) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'The selected feedback file is not a valid supported audio or video file.' })
  }

  let processedMedia
  try {
    const existing = await pool.query('SELECT file_name FROM published_feedback WHERE id = $1', [id])
    if (!existing.rows[0]) {
      if (file) await fs.unlink(file.path).catch(() => undefined)
      return response.status(404).json({ message: 'Feedback entry not found.' })
    }
    let result
    if (file) {
      processedMedia = await browserCompatibleFeedbackMedia(file)
      result = await pool.query(
        `UPDATE published_feedback
         SET full_name = $1, role_or_location = $2, rating = $3, message = $4, translations = $5::jsonb,
           media_type = $6, file_name = $7, original_name = $8, mime_type = $9, file_size = $10, updated_at = NOW()
         WHERE id = $11
         RETURNING ${publishedFeedbackColumns}`,
        [
          fields.fullName,
          fields.roleOrLocation,
          fields.rating,
          fields.message,
          JSON.stringify(fields.translations),
          processedMedia.type,
          processedMedia.fileName,
          processedMedia.originalName,
          processedMedia.mimeType,
          processedMedia.fileSize,
          id,
        ],
      )
      if (existing.rows[0].file_name) await fs.unlink(path.join(config.uploadDirectory, existing.rows[0].file_name)).catch(() => undefined)
    } else {
      result = await pool.query(
        `UPDATE published_feedback
         SET full_name = $1, role_or_location = $2, rating = $3, message = $4, translations = $5::jsonb, updated_at = NOW()
         WHERE id = $6
         RETURNING ${publishedFeedbackColumns}`,
        [fields.fullName, fields.roleOrLocation, fields.rating, fields.message, JSON.stringify(fields.translations), id],
      )
    }
    const { rows } = result
    if (!rows[0]) return response.status(404).json({ message: 'Feedback entry not found.' })
    return response.json({ feedback: rows[0] })
  } catch (error) {
    if (file) await fs.unlink(processedMedia?.outputPath ?? file.path).catch(() => undefined)
    return next(error)
  }
})

router.delete('/admin/feedback/:id', authenticateAdmin, async (request, response, next) => {
  const id = feedbackId(request.params.id)
  if (!id) return response.status(400).json({ message: 'Choose a valid feedback entry.' })

  try {
    const { rows } = await pool.query('DELETE FROM published_feedback WHERE id = $1 RETURNING file_name', [id])
    if (!rows[0]) return response.status(404).json({ message: 'Feedback entry not found.' })
    if (rows[0].file_name) await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch(() => undefined)
    return response.status(204).end()
  } catch (error) {
    return next(error)
  }
})

router.use((error, _request, response, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return response.status(400).json({ message: 'The selected upload is larger than the allowed file-size limit.' })
    return response.status(400).json({ message: error.message })
  }
  if (error.message?.startsWith('Upload the payment screenshot')) {
    return response.status(400).json({ message: error.message })
  }
  if (error.message?.startsWith('Upload feedback as')) return response.status(400).json({ message: error.message })
  return next(error)
})

export { router as submissionsRouter }
