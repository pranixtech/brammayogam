import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { DEFAULT_AADHI_NATHAR_DESCRIPTION, DEFAULT_AADHI_NATHAR_DESCRIPTION_EN } from '../data/spiritualImage.js'
import { pool } from '../db.js'
import { cleanTranslations, legacyValue } from '../localizedContent.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'

const router = Router()
const allowedImages = new Set(['image/jpeg', 'image/png', 'image/webp'])
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 1 },
  fileFilter: (_request, file, callback) => {
    const allowed = allowedImages.has(file.mimetype)
    callback(allowed ? null : new Error('Only JPG, PNG and WebP images are allowed.'), allowed)
  },
})

function toSpiritualImage(row) {
  const fileName = String(row?.file_name ?? '').trim()
  const description = String(row?.description ?? '').trim() || DEFAULT_AADHI_NATHAR_DESCRIPTION
  const isTamil = /[\u0B80-\u0BFF]/.test(description)
  return {
    id: row?.id ?? 1,
    image: fileName ? `/uploads/${fileName}` : '/aadhi-nathar.jpeg',
    description,
    translations: Object.keys(row?.translations || {}).length ? row.translations : {
      en: { description: !isTamil ? description : description === DEFAULT_AADHI_NATHAR_DESCRIPTION ? DEFAULT_AADHI_NATHAR_DESCRIPTION_EN : '' },
      ta: { description: isTamil ? description : '' },
    },
    updatedAt: row?.updated_at ?? null,
    isDefault: !fileName,
  }
}

router.get('/spiritual-image', async (_request, response, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM homepage_spiritual_image ORDER BY id')
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    return response.json({ spiritualImage: toSpiritualImage(rows[0]), slides: rows.map(toSpiritualImage) })
  } catch (error) {
    return next(error)
  }
})

// Preserve the original image-only endpoint for existing admin sessions.
router.post('/admin/spiritual-image', authenticateAdmin, upload.single('image'), (req, res, next) => saveSlide(req, res, next, true))
router.post('/admin/spiritual-image/slides', authenticateAdmin, upload.single('image'), saveSlide)
router.put('/admin/spiritual-image/slides/:id', authenticateAdmin, upload.single('image'), saveSlide)

async function saveSlide(request, response, next, legacy = false) {
  const adding = !legacy && request.method === 'POST'
  const id = legacy ? 1 : Number(request.params.id)
  if (!adding && ![1, 2, 3].includes(id)) return response.sendStatus(404)
  const file = request.file
  if ((legacy || adding) && !file) return response.status(400).json({ message: 'Choose a JPG, PNG or WebP image.' })
  const translations = cleanTranslations(request.body?.translations, {
    title: { maxLength: 120 }, description: { required: true, maxLength: 5000 },
  })
  if (!legacy && !translations) {
    return response.status(400).json({ message: 'Provide both descriptions. Enter titles in both languages (up to 120 characters each) or leave both blank.' })
  }
  if (!legacy && (translations.en.description.length < 20 || translations.ta.description.length < 20)) {
    return response.status(400).json({ message: 'Enter Tamil and English descriptions between 20 and 5,000 characters.' })
  }
  const fileName = file ? `${crypto.randomUUID()}.webp` : null
  let client
  let committed = false
  try {
    const metadata = file && await sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toFile(path.join(config.uploadDirectory, fileName))
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261208])
    const { rows } = await client.query('SELECT id, file_name FROM homepage_spiritual_image FOR UPDATE')
    const slot = adding ? [2, 3].find(n => !rows.some(row => row.id === n)) : id
    const existing = rows.find(row => row.id === slot)
    if (!slot || (!adding && !existing)) {
      throw Object.assign(new Error(adding ? 'Maximum of three slides reached.' : 'Slide no longer exists. Refresh the page.'), { statusCode: 409 })
    }
    const values = [slot, fileName, file?.originalname, metadata?.size,
      legacy ? null : legacyValue(translations, 'description'), legacy ? null : JSON.stringify(translations)]
    const result = await client.query(adding
      ? `INSERT INTO homepage_spiritual_image (id, file_name, original_name, file_size, description, translations)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb) RETURNING *`
      : `UPDATE homepage_spiritual_image SET file_name = COALESCE($2, file_name),
           original_name = COALESCE($3, original_name), file_size = COALESCE($4, file_size),
           description = COALESCE($5, description), translations = COALESCE($6::jsonb, translations),
           updated_at = NOW() WHERE id = $1 RETURNING *`, values)
    await client.query('COMMIT')
    committed = true
    if (file && existing?.file_name) await fs.unlink(path.join(config.uploadDirectory, existing.file_name)).catch(() => {})
    return response.json({ spiritualImage: toSpiritualImage(result.rows[0]) })
  } catch (error) {
    if (!committed) {
      if (client) await client.query('ROLLBACK').catch(() => {})
      if (fileName) await fs.unlink(path.join(config.uploadDirectory, fileName)).catch(() => {})
    }
    if (error.statusCode === 409) return response.status(409).json({ message: error.message })
    return next(error)
  } finally {
    client?.release()
  }
}

router.delete('/admin/spiritual-image/slides/:id', authenticateAdmin, async (request, response) => {
  if (!['2', '3'].includes(request.params.id)) return response.sendStatus(404)
  const { rows: [slide] } = await pool.query('DELETE FROM homepage_spiritual_image WHERE id = $1 RETURNING file_name', [request.params.id])
  if (!slide) return response.status(404).json({ message: 'Slide no longer exists.' })
  if (slide.file_name) await fs.unlink(path.join(config.uploadDirectory, slide.file_name)).catch(() => {})
  return response.sendStatus(204)
})

router.put('/admin/spiritual-image/description', authenticateAdmin, async (request, response, next) => {
  const translations = cleanTranslations(request.body?.translations, { description: { required: true, maxLength: 5000 } })
  const description = legacyValue(translations, 'description')
  if (!translations || translations.en.description.length < 20 || translations.ta.description.length < 20) {
    return response.status(400).json({ message: 'Enter Tamil and English descriptions between 20 and 5,000 characters.' })
  }
  try {
    const { rows } = await pool.query(
      `INSERT INTO homepage_spiritual_image (id, description, translations, updated_at)
       VALUES (1, $1, $2::jsonb, NOW())
       ON CONFLICT (id) DO UPDATE
         SET description = EXCLUDED.description,
             translations = EXCLUDED.translations,
             updated_at = NOW()
       RETURNING file_name, description, translations, updated_at`,
      [description, JSON.stringify(translations)],
    )
    return response.json({ spiritualImage: toSpiritualImage(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.delete('/admin/spiritual-image', authenticateAdmin, async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      `WITH existing AS (
         SELECT file_name AS old_file_name
           FROM homepage_spiritual_image
          WHERE id = 1
       ), updated AS (
         UPDATE homepage_spiritual_image
            SET file_name = NULL,
                original_name = NULL,
                file_size = NULL,
                updated_at = NOW()
          WHERE id = 1
          RETURNING file_name, description, translations, updated_at
       )
       SELECT updated.*, existing.old_file_name
         FROM updated CROSS JOIN existing`,
    )
    if (rows[0]?.old_file_name) {
      await fs.unlink(path.join(config.uploadDirectory, rows[0].old_file_name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    return response.json({ spiritualImage: toSpiritualImage(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.use((error, _request, response, next) => {
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') return response.status(400).json({ message: 'The image must be 10 MB or smaller.' })
    return response.status(400).json({ message: error.message })
  }
  if (error?.message === 'Only JPG, PNG and WebP images are allowed.') {
    return response.status(400).json({ message: error.message })
  }
  return next(error)
})

export { router as spiritualImageRouter }
