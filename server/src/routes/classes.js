import { cleanMeetingUrl } from '../meetingUrl.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { pool } from '../db.js'
import { cleanTranslations, legacyValue } from '../localizedContent.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'

const router = Router()

// Older benefits are plain strings. New ones contain a Quill document with
// text inserts only. Reject embeds, edit operations and unknown formatting.
function cleanClassBenefit(value) {
  if (typeof value === 'string') return value.trim()
  if (!Array.isArray(value?.ops)) return null
  let hasText = false
  for (const op of value.ops) {
    if (typeof op?.insert !== 'string' || !op.insert || Object.keys(op).some(key => !['insert', 'attributes'].includes(key))) return null
    if (op.insert.trim()) hasText = true
    if (op.attributes === undefined) continue
    if (!op.attributes || typeof op.attributes !== 'object' || Array.isArray(op.attributes)) return null
    for (const [key, format] of Object.entries(op.attributes)) {
      if (key === 'list' && ['ordered', 'bullet'].includes(format) && /^\n+$/.test(op.insert)) continue
      if (['bold', 'italic', 'underline', 'strike'].includes(key) && format === true) continue
      return null
    }
  }
  if (!hasText || !value.ops.at(-1).insert.endsWith('\n')) return null
  return { ops: value.ops }
}

const classFields = {
  title: { required: true, maxLength: 120 },
  benefits: { type: 'list', paired: true, maxItems: 30, cleanItem: cleanClassBenefit },
}
const translationError = 'Enter both class titles and a matching English and Tamil version of each benefit (up to 30 benefits).'
const allowedImages = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
}

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDirectory,
    filename: (_request, file, callback) => callback(null, `${crypto.randomUUID()}${allowedImages[file.mimetype]}`),
  }),
  limits: { fileSize: config.maxUploadBytes, fieldSize: 10 * 1024 * 1024, files: 1 },
  fileFilter: (_request, file, callback) => callback(null, Boolean(allowedImages[file.mimetype])),
})

function toUpcomingClass(row) {
  return {
    id: String(row.id),
    title: row.title,
    translations: row.translations || {},
    feeAmount: row.fee_amount === null ? null : Number(row.fee_amount),
    feeUsd: row.fee_usd === null ? null : Number(row.fee_usd),
    nonRefundable: row.non_refundable,
    image: `/uploads/${row.file_name}`,
    createdAt: row.created_at,
  }
}

function toAdminUpcomingClass(row) {
  return { ...toUpcomingClass(row), meetingUrl: row.meeting_url || '' }
}

function cleanFeeAmount(value) {
  const amount = String(value ?? '').trim()
  if (!/^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(amount)) return null
  const parsed = Number(amount)
  return parsed <= 500000 ? parsed : null
}

function cleanUsdFee(value) {
  const amount = String(value ?? '').trim()
  if (!amount) return undefined
  if (!/^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(amount)) return null
  const parsed = Number(amount)
  return parsed <= 500000 ? parsed : null
}

function cleanNonRefundable(value) {
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return null
}

router.get('/upcoming-classes', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, title, translations, fee_amount, fee_usd, non_refundable, file_name, created_at FROM upcoming_classes WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 10',
    )
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    return response.json({ classes: rows.map(toUpcomingClass) })
  } catch (error) {
    return next(error)
  }
})

router.get('/admin/upcoming-classes', authenticateAdmin, async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, created_at FROM upcoming_classes WHERE deleted_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 10',
    )
    response.set('Cache-Control', 'no-store')
    return response.json({ classes: rows.map(toAdminUpcomingClass) })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/upcoming-classes', authenticateAdmin, upload.single('image'), async (request, response, next) => {
  const file = request.file
  const translations = cleanTranslations(request.body?.translations, classFields)
  const title = legacyValue(translations, 'title')
  const meetingUrl = cleanMeetingUrl(request.body?.meetingUrl)
  const feeAmount = cleanFeeAmount(request.body?.feeAmount)
  const feeUsd = cleanUsdFee(request.body?.feeUsd)
  const nonRefundable = cleanNonRefundable(request.body?.nonRefundable)
  if (!file) return response.status(400).json({ message: 'Choose a JPG, PNG or WebP image.' })
  if (!title) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: translationError })
  }
  if (meetingUrl === null) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Use a valid Zoom or Google Meet link.' })
  }
  if (feeAmount === null || feeUsd === null || nonRefundable === null) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter a valid class fee between ₹1 and ₹5,00,000 and choose the refund policy.' })
  }

  const webpName = `${crypto.randomUUID()}.webp`
  const webpPath = path.join(config.uploadDirectory, webpName)
  let client
  try {
    await sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 86 })
      .toFile(webpPath)
    await fs.unlink(file.path)

    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261029])
    const { rows: countRows } = await client.query('SELECT COUNT(*)::integer AS count FROM upcoming_classes WHERE deleted_at IS NULL')
    if (countRows[0].count >= 10) {
      await client.query('ROLLBACK')
      await fs.unlink(webpPath).catch(() => undefined)
      return response.status(409).json({ message: 'Only 10 upcoming class images can be published. Delete one before adding another.' })
    }
    const fileSize = (await fs.stat(webpPath)).size
    const { rows } = await client.query(
      `INSERT INTO upcoming_classes (title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, original_name, file_size)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, created_at`,
      [title, JSON.stringify(translations), meetingUrl, feeAmount, feeUsd ?? null, nonRefundable, webpName, file.originalname, fileSize],
    )
    await client.query('COMMIT')
    return response.status(201).json({ upcomingClass: toAdminUpcomingClass(rows[0]) })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    await fs.unlink(file.path).catch(() => undefined)
    await fs.unlink(webpPath).catch(() => undefined)
    return next(error)
  } finally {
    client?.release()
  }
})

router.put('/admin/upcoming-classes/:id', authenticateAdmin, upload.single('image'), async (request, response, next) => {
  const file = request.file
  const translations = cleanTranslations(request.body?.translations, classFields)
  const title = legacyValue(translations, 'title')
  const meetingUrl = cleanMeetingUrl(request.body?.meetingUrl)
  const feeAmount = cleanFeeAmount(request.body?.feeAmount)
  const feeUsd = cleanUsdFee(request.body?.feeUsd)
  const nonRefundable = cleanNonRefundable(request.body?.nonRefundable)
  if (!title) {
    await fs.unlink(file?.path).catch(() => undefined)
    return response.status(400).json({ message: translationError })
  }
  if (meetingUrl === null) {
    await fs.unlink(file?.path).catch(() => undefined)
    return response.status(400).json({ message: 'Use a valid Zoom or Google Meet link.' })
  }
  if (feeAmount === null || feeUsd === null || nonRefundable === null) {
    await fs.unlink(file?.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter a valid class fee between ₹1 and ₹5,00,000 and choose the refund policy.' })
  }

  const webpName = file ? `${crypto.randomUUID()}.webp` : ''
  const webpPath = file ? path.join(config.uploadDirectory, webpName) : ''
  try {
    if (file) {
      await sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: 1800, height: 1800, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 86 })
        .toFile(webpPath)
      await fs.unlink(file.path)
    }

    const existing = await pool.query(
      'SELECT file_name, original_name, file_size FROM upcoming_classes WHERE id = $1 AND deleted_at IS NULL',
      [request.params.id],
    )
    if (!existing.rows[0]) {
      if (webpPath) await fs.unlink(webpPath).catch(() => undefined)
      return response.status(404).json({ message: 'Upcoming class not found.' })
    }
    const image = file
      ? { fileName: webpName, originalName: file.originalname, fileSize: (await fs.stat(webpPath)).size }
      : {
          fileName: existing.rows[0].file_name,
          originalName: existing.rows[0].original_name,
          fileSize: existing.rows[0].file_size,
        }
    const { rows } = await pool.query(
      `UPDATE upcoming_classes
       SET title = $1, translations = $2::jsonb, meeting_url = $3, fee_amount = $4, fee_usd = $5, non_refundable = $6,
           file_name = $7, original_name = $8, file_size = $9
       WHERE id = $10 AND deleted_at IS NULL
       RETURNING id, title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, created_at`,
      [title, JSON.stringify(translations), meetingUrl, feeAmount, feeUsd ?? null, nonRefundable, image.fileName, image.originalName, image.fileSize, request.params.id],
    )
    if (!rows[0]) {
      if (webpPath) await fs.unlink(webpPath).catch(() => undefined)
      return response.status(404).json({ message: 'Upcoming class not found.' })
    }
    if (file && existing.rows[0].file_name !== image.fileName) {
      await fs.unlink(path.join(config.uploadDirectory, existing.rows[0].file_name)).catch(() => undefined)
    }
    return response.json({ upcomingClass: toAdminUpcomingClass(rows[0]) })
  } catch (error) {
    await fs.unlink(file?.path).catch(() => undefined)
    if (webpPath) await fs.unlink(webpPath).catch(() => undefined)
    return next(error)
  }
})

router.patch('/admin/upcoming-classes/:id/meeting-link', authenticateAdmin, async (request, response, next) => {
  const meetingUrl = cleanMeetingUrl(request.body?.meetingUrl)
  if (meetingUrl === null) return response.status(400).json({ message: 'Use a valid Zoom or Google Meet link.' })
  try {
    const { rows } = await pool.query(
      `UPDATE upcoming_classes SET meeting_url = $1 WHERE id = $2 AND deleted_at IS NULL
       RETURNING id, title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, created_at`,
      [meetingUrl, request.params.id],
    )
    if (!rows[0]) return response.status(404).json({ message: 'Upcoming class not found.' })
    return response.json({ upcomingClass: toAdminUpcomingClass(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.patch('/admin/upcoming-classes/:id/fees', authenticateAdmin, async (request, response, next) => {
  const feeAmount = cleanFeeAmount(request.body?.feeAmount)
  const nonRefundable = cleanNonRefundable(request.body?.nonRefundable)
  if (feeAmount === null || nonRefundable === null) {
    return response.status(400).json({ message: 'Enter a valid class fee between ₹1 and ₹5,00,000 and choose the refund policy.' })
  }
  try {
    const { rows } = await pool.query(
      `UPDATE upcoming_classes SET fee_amount = $1, non_refundable = $2 WHERE id = $3 AND deleted_at IS NULL
       RETURNING id, title, translations, meeting_url, fee_amount, fee_usd, non_refundable, file_name, created_at`,
      [feeAmount, nonRefundable, request.params.id],
    )
    if (!rows[0]) return response.status(404).json({ message: 'Upcoming class not found.' })
    return response.json({ upcomingClass: toAdminUpcomingClass(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.delete('/admin/upcoming-classes/:id', authenticateAdmin, async (request, response, next) => {
  try {
    const { rows } = await pool.query(
      // Payment orders reference the class even if checkout was never completed.
      `WITH removed AS (
         UPDATE upcoming_classes SET deleted_at = NOW(), meeting_url = ''
         WHERE id = $1 AND deleted_at IS NULL
         RETURNING id, file_name
       ), cleared_popup AS (
         DELETE FROM site_entry_popup WHERE class_id IN (SELECT id FROM removed)
       )
       SELECT file_name FROM removed`,
      [request.params.id],
    )
    if (!rows.length) return response.status(404).json({ message: 'Upcoming class not found.' })
    await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch((error) => {
      if (error.code !== 'ENOENT') console.error('Failed to remove deleted class image', error)
    })
    return response.status(204).end()
  } catch (error) {
    return next(error)
  }
})

router.use((error, _request, response, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FIELD_VALUE') return response.status(400).json({ message: 'The combined class text and formatting must fit within 10 MB.' })
    if (error.code === 'LIMIT_FILE_SIZE') return response.status(400).json({ message: 'Class images must be 10 MB or smaller.' })
    return response.status(400).json({ message: error.message })
  }
  return next(error)
})

export { router as classesRouter }
