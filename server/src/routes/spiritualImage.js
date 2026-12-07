import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Router } from 'express'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { pool } from '../db.js'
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
  return row ? {
    image: `/uploads/${row.file_name}`,
    updatedAt: row.updated_at,
    isDefault: false,
  } : {
    image: '/aadhi-nathar.jpeg',
    updatedAt: null,
    isDefault: true,
  }
}

router.get('/spiritual-image', async (_request, response, next) => {
  try {
    const { rows } = await pool.query('SELECT file_name, updated_at FROM homepage_spiritual_image WHERE id = 1')
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    return response.json({ spiritualImage: toSpiritualImage(rows[0]) })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/spiritual-image', authenticateAdmin, upload.single('image'), async (request, response, next) => {
  const file = request.file
  if (!file) return response.status(400).json({ message: 'Choose a JPG, PNG or WebP image.' })

  const fileName = `${crypto.randomUUID()}.webp`
  const outputPath = path.join(config.uploadDirectory, fileName)
  let oldFileName
  let client
  try {
    const metadata = await sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 })
      .rotate()
      .resize({ width: 2200, height: 2200, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 90 })
      .toFile(outputPath)
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261208])
    const { rows: existingRows } = await client.query('SELECT file_name FROM homepage_spiritual_image WHERE id = 1')
    oldFileName = existingRows[0]?.file_name || ''
    const { rows } = await client.query(
      `INSERT INTO homepage_spiritual_image (id, file_name, original_name, file_size, updated_at)
       VALUES (1, $1, $2, $3, NOW())
       ON CONFLICT (id) DO UPDATE
         SET file_name = EXCLUDED.file_name,
             original_name = EXCLUDED.original_name,
             file_size = EXCLUDED.file_size,
             updated_at = NOW()
       RETURNING file_name, updated_at`,
      [fileName, file.originalname, metadata.size],
    )
    await client.query('COMMIT')
    if (oldFileName && oldFileName !== fileName) {
      await fs.unlink(path.join(config.uploadDirectory, oldFileName)).catch(() => undefined)
    }
    return response.json({ spiritualImage: toSpiritualImage(rows[0]) })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    await fs.unlink(outputPath).catch(() => undefined)
    return next(error)
  } finally {
    client?.release()
  }
})

router.delete('/admin/spiritual-image', authenticateAdmin, async (_request, response, next) => {
  try {
    const { rows } = await pool.query('DELETE FROM homepage_spiritual_image WHERE id = 1 RETURNING file_name')
    if (rows[0]?.file_name) {
      await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
    }
    return response.json({ spiritualImage: toSpiritualImage(null) })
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
