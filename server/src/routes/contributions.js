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

const MAX_CONTRIBUTIONS = 5
const router = Router()
const mediaTypes = {
  'image/jpeg': { type: 'image', extension: '.jpg' },
  'image/png': { type: 'image', extension: '.png' },
  'image/webp': { type: 'image', extension: '.webp' },
  'video/mp4': { type: 'video', extension: '.mp4' },
  'video/webm': { type: 'video', extension: '.webm' },
}

const upload = multer({
  storage: multer.diskStorage({
    destination: config.uploadDirectory,
    filename: (_request, file, callback) => {
      callback(null, `${crypto.randomUUID()}${mediaTypes[file.mimetype].extension}`)
    },
  }),
  limits: { fileSize: config.maxActivityUploadBytes, files: 1 },
  fileFilter: (_request, file, callback) => {
    callback(null, Boolean(mediaTypes[file.mimetype]))
  },
})

function toContribution(row) {
  return {
    id: String(row.id),
    quote: row.quote,
    translations: row.translations || {},
    mediaType: row.media_type,
    src: `/uploads/${row.file_name}`,
    createdAt: row.created_at,
  }
}

async function isValidVideo(file) {
  const handle = await fs.open(file.path, 'r')
  try {
    const header = Buffer.alloc(16)
    const { bytesRead } = await handle.read(header, 0, header.length, 0)
    if (file.mimetype === 'video/mp4') {
      return bytesRead >= 12 && header.toString('ascii', 4, 8) === 'ftyp'
    }
    return bytesRead >= 4 && header.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))
  } finally {
    await handle.close()
  }
}

router.get('/contributions', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, quote, translations, media_type, file_name, created_at
       FROM annathanam_contributions ORDER BY created_at ASC, id ASC LIMIT $1`,
      [MAX_CONTRIBUTIONS],
    )
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    response.json({ contributions: rows.map(toContribution), limit: MAX_CONTRIBUTIONS })
  } catch (error) {
    next(error)
  }
})

router.post('/admin/contributions', authenticateAdmin, upload.single('media'), async (request, response, next) => {
  const file = request.file
  const translations = cleanTranslations(request.body?.translations, { quote: { required: true, maxLength: 1000 } })
  const quote = legacyValue(translations, 'quote')
  const mediaType = file && mediaTypes[file.mimetype]?.type

  if (!file) return response.status(400).json({ message: 'Choose a JPG, PNG, WebP, MP4 or WebM file.' })
  if (!quote) {
    await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter the quote shown below the media.' })
  }

  let finalPath = file.path
  let imageOutputPath
  let client
  try {
    if (mediaType === 'image') {
      const webpName = `${crypto.randomUUID()}.webp`
      const webpPath = path.join(config.uploadDirectory, webpName)
      imageOutputPath = webpPath
      try {
        await sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
          .rotate()
          .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 86 })
          .toFile(webpPath)
      } catch {
        await fs.unlink(file.path).catch(() => undefined)
        await fs.unlink(webpPath).catch(() => undefined)
        return response.status(400).json({ message: 'The selected image could not be read.' })
      }
      await fs.unlink(file.path)
      finalPath = webpPath
    } else if (!(await isValidVideo(file))) {
      await fs.unlink(file.path)
      return response.status(400).json({ message: 'The selected video is not a valid MP4 or WebM file.' })
    }

    const fileName = path.basename(finalPath)
    const fileSize = (await fs.stat(finalPath)).size
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('LOCK TABLE annathanam_contributions IN EXCLUSIVE MODE')
    const { rows: countRows } = await client.query('SELECT COUNT(*)::int AS count FROM annathanam_contributions')
    if (countRows[0].count >= MAX_CONTRIBUTIONS) {
      await client.query('ROLLBACK')
      await fs.unlink(finalPath).catch(() => undefined)
      return response.status(409).json({ message: 'Only five Annathanam contributions can be published. Delete one before adding another.' })
    }

    const { rows } = await client.query(
      `INSERT INTO annathanam_contributions (quote, translations, media_type, file_name, original_name, file_size)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6)
       RETURNING id, quote, translations, media_type, file_name, created_at`,
      [quote, JSON.stringify(translations), mediaType, fileName, file.originalname, fileSize],
    )
    await client.query('COMMIT')
    return response.status(201).json({ contribution: toContribution(rows[0]), limit: MAX_CONTRIBUTIONS })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    await fs.unlink(finalPath).catch(() => undefined)
    if (finalPath !== file.path) await fs.unlink(file.path).catch(() => undefined)
    if (imageOutputPath && imageOutputPath !== finalPath) await fs.unlink(imageOutputPath).catch(() => undefined)
    return next(error)
  } finally {
    client?.release()
  }
})

router.patch('/admin/contributions/:id', authenticateAdmin, upload.single('media'), async (request, response, next) => {
  const file = request.file
  const translations = cleanTranslations(request.body?.translations, { quote: { required: true, maxLength: 1000 } })
  const quote = legacyValue(translations, 'quote')
  const mediaType = file && mediaTypes[file.mimetype]?.type

  if (!quote) {
    if (file) await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'Enter the quote shown below the media.' })
  }
  if (quote.length > 1000) {
    if (file) await fs.unlink(file.path).catch(() => undefined)
    return response.status(400).json({ message: 'The Annathanam quote must contain 1000 characters or fewer.' })
  }

  let finalPath = file?.path
  let imageOutputPath
  try {
    const existing = await pool.query(
      'SELECT id, file_name FROM annathanam_contributions WHERE id = $1',
      [request.params.id],
    )
    if (!existing.rows.length) {
      if (file) await fs.unlink(file.path).catch(() => undefined)
      return response.status(404).json({ message: 'Annathanam contribution not found.' })
    }

    let result
    if (file) {
      if (mediaType === 'image') {
        const webpName = `${crypto.randomUUID()}.webp`
        const webpPath = path.join(config.uploadDirectory, webpName)
        imageOutputPath = webpPath
        try {
          await sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
            .rotate()
            .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 86 })
            .toFile(webpPath)
        } catch {
          await fs.unlink(file.path).catch(() => undefined)
          await fs.unlink(webpPath).catch(() => undefined)
          return response.status(400).json({ message: 'The selected image could not be read.' })
        }
        await fs.unlink(file.path)
        finalPath = webpPath
      } else if (!(await isValidVideo(file))) {
        await fs.unlink(file.path)
        return response.status(400).json({ message: 'The selected video is not a valid MP4 or WebM file.' })
      }

      const fileName = path.basename(finalPath)
      const fileSize = (await fs.stat(finalPath)).size
      result = await pool.query(
        `UPDATE annathanam_contributions
         SET quote = $1, translations = $2::jsonb, media_type = $3, file_name = $4, original_name = $5, file_size = $6
         WHERE id = $7
         RETURNING id, quote, translations, media_type, file_name, created_at`,
        [quote, JSON.stringify(translations), mediaType, fileName, file.originalname, fileSize, request.params.id],
      )
      await fs.unlink(path.join(config.uploadDirectory, existing.rows[0].file_name)).catch(() => undefined)
    } else {
      result = await pool.query(
        `UPDATE annathanam_contributions SET quote = $1, translations = $2::jsonb WHERE id = $3
         RETURNING id, quote, translations, media_type, file_name, created_at`,
        [quote, JSON.stringify(translations), request.params.id],
      )
    }

    return response.json({ contribution: toContribution(result.rows[0]), limit: MAX_CONTRIBUTIONS })
  } catch (error) {
    if (file && finalPath) await fs.unlink(finalPath).catch(() => undefined)
    if (file && finalPath !== file.path) await fs.unlink(file.path).catch(() => undefined)
    if (imageOutputPath && imageOutputPath !== finalPath) await fs.unlink(imageOutputPath).catch(() => undefined)
    return next(error)
  }
})

router.delete('/admin/contributions/:id', authenticateAdmin, async (request, response, next) => {
  try {
    const { rows } = await pool.query(
      'DELETE FROM annathanam_contributions WHERE id = $1 RETURNING file_name',
      [request.params.id],
    )
    if (!rows.length) return response.status(404).json({ message: 'Annathanam contribution not found.' })
    await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch((error) => {
      if (error.code !== 'ENOENT') throw error
    })
    return response.status(204).end()
  } catch (error) {
    return next(error)
  }
})

router.use((error, _request, response, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return response.status(400).json({ message: 'Annathanam media files must be 100 MB or smaller.' })
    }
    return response.status(400).json({ message: error.message })
  }
  return next(error)
})

export { router as contributionsRouter }
