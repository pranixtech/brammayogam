import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser } from '../middleware/authenticateUser.js'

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
  id, title, subtitle, description, benefits,
  CASE WHEN file_name <> '' THEN '/uploads/' || file_name ELSE NULL END AS image,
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
  const title = cleanText(body?.title, 160)
  const subtitle = cleanText(body?.subtitle ?? '', 240)
  const description = cleanText(body?.description ?? '', 2000)
  let rawBenefits = []
  if (Array.isArray(body?.benefits)) rawBenefits = body.benefits
  else if (typeof body?.benefits === 'string') {
    try {
      const parsedBenefits = JSON.parse(body.benefits)
      if (Array.isArray(parsedBenefits)) rawBenefits = parsedBenefits
    } catch {
      return null
    }
  }
  const benefits = rawBenefits.map((item) => cleanText(item, 500)).filter(Boolean).slice(0, 30)
  const sortOrder = Number(body?.sortOrder ?? 0)
  const isPublished = body?.isPublished === true || body?.isPublished === 'true'
  const meetingUrl = cleanMeetingUrl(body?.meetingUrl)
  if (!title || subtitle === null || description === null || !Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 10000) return null
  if (meetingUrl === null) return null
  return { title, subtitle, description, benefits, sortOrder, isPublished, meetingUrl }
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

router.post('/deeksha-submissions', authenticateUser, submissionLimiter, async (request, response, next) => {
  const accountResult = await pool.query('SELECT full_name, email, COALESCE(whatsapp_number, phone) AS phone FROM user_accounts WHERE id = $1', [request.user.id]).catch(next)
  if (!accountResult) return
  const account = accountResult.rows[0]
  if (!account) return response.status(401).json({ message: 'User account not found. Please log in again.' })
  const fullName = account.full_name
  const email = account.email || ''
  const phone = account.phone ? `+${account.phone}` : ''
  const city = cleanText(request.body?.city ?? '', 100)
  const country = String(request.body?.country ?? '').trim().toUpperCase()
  const message = cleanText(request.body?.message ?? '', 1000)
  const selectedIds = [...new Set(Array.isArray(request.body?.programIds) ? request.body.programIds.map(positiveId).filter(Boolean) : [])]
  const consent = request.body?.consent === true

  if (!fullName || !phone || city === null || message === null) return response.status(400).json({ message: 'Enter your name and phone number.' })
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return response.status(400).json({ message: 'Enter a valid email address.' })
  if (!/^[+\d][\d\s()-]*$/.test(phone) || phone.replace(/\D/g, '').length < 7 || phone.replace(/\D/g, '').length > 15) {
    return response.status(400).json({ message: 'Enter a valid phone or WhatsApp number.' })
  }
  if (country && !/^[A-Z]{2}$/.test(country)) return response.status(400).json({ message: 'Choose a valid country.' })
  if (!selectedIds.length || selectedIds.length > 20) return response.status(400).json({ message: 'Choose at least one Deeksha program.' })
  if (!consent) return response.status(400).json({ message: 'Please agree to be contacted about your Deeksha selection.' })

  try {
    const { rows: programs } = await pool.query(
      `SELECT id, title FROM deeksha_programs
       WHERE is_published = TRUE AND id = ANY($1::bigint[])
       ORDER BY sort_order ASC, id ASC`,
      [selectedIds],
    )
    if (programs.length !== selectedIds.length) return response.status(400).json({ message: 'One or more selected Deeksha programs are no longer available.' })
    const snapshot = programs.map((program) => ({ id: String(program.id), title: program.title }))
    const { rows } = await pool.query(
      `INSERT INTO deeksha_submissions
        (full_name, email, phone, city, country, message, selected_programs, user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING id, created_at AS "createdAt"`,
      [fullName, email, phone, city, country, message, JSON.stringify(snapshot), request.user.id],
    )
    return response.status(201).json({ submission: rows[0] })
  } catch (error) {
    return next(error)
  }
})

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
    return response.status(400).json({ message: 'Enter valid Deeksha program details.' })
  }
  if (!request.file) return response.status(400).json({ message: 'Choose an image for this Deeksha program.' })

  let convertedImage
  try {
    convertedImage = await convertDeekshaImage(request.file)
    const { rows } = await pool.query(
      `INSERT INTO deeksha_programs
        (title, subtitle, description, meeting_url, benefits, sort_order, is_published, file_name, original_name, file_size)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)
       RETURNING ${adminProgramColumns}`,
      [
        fields.title,
        fields.subtitle,
        fields.description,
        fields.meetingUrl,
        JSON.stringify(fields.benefits),
        fields.sortOrder,
        fields.isPublished,
        convertedImage.fileName,
        request.file.originalname,
        convertedImage.fileSize,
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
    return response.status(400).json({ message: 'Enter valid Deeksha program details.' })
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
         sort_order = $6, is_published = $7, file_name = $8, original_name = $9, file_size = $10,
         updated_at = NOW()
       WHERE id = $11
       RETURNING ${adminProgramColumns}`,
      [
        fields.title,
        fields.subtitle,
        fields.description,
        fields.meetingUrl,
        JSON.stringify(fields.benefits),
        fields.sortOrder,
        fields.isPublished,
        imageDetails.fileName,
        imageDetails.originalName,
        imageDetails.fileSize,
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
    const { rows } = await pool.query('DELETE FROM deeksha_programs WHERE id = $1 AND seed_key IS NULL RETURNING id, file_name', [id])
    if (!rows[0]) return response.status(409).json({ message: 'Built-in Deeksha programs can be unpublished or edited, but not deleted.' })
    await removeUploadedFile(rows[0].file_name)
    return response.status(204).end()
  } catch (error) {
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
    whereClause = `WHERE full_name ILIKE $1 OR email ILIKE $1 OR phone ILIKE $1 OR selected_programs::text ILIKE $1 OR id::text ILIKE $1`
  }
  try {
    const { rows } = await pool.query(
      `SELECT id, user_id AS "userId", full_name AS "fullName", email, phone, city, country, message,
        selected_programs AS "selectedPrograms", created_at AS "createdAt"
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
