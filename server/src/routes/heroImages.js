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
const MAX_HERO_IMAGES = 3
const allowedImages = new Set(['image/jpeg', 'image/png', 'image/webp'])
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: MAX_HERO_IMAGES },
  fileFilter: (_request, file, callback) => {
    const allowed = allowedImages.has(file.mimetype)
    callback(allowed ? null : new Error('Only JPG, PNG and WebP images are allowed.'), allowed)
  },
})

function toHeroImage(row) {
  return {
    id: String(row.id),
    image: `/uploads/${row.file_name}`,
    createdAt: row.created_at,
  }
}

router.get('/hero-images', async (_request, response, next) => {
  try {
    const { rows } = await pool.query(
      'SELECT id, file_name, created_at FROM homepage_hero_images ORDER BY created_at ASC, id ASC LIMIT $1',
      [MAX_HERO_IMAGES],
    )
    response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
    return response.json({ heroImages: rows.map(toHeroImage), limit: MAX_HERO_IMAGES })
  } catch (error) {
    return next(error)
  }
})

router.post('/admin/hero-images', authenticateAdmin, upload.array('images', MAX_HERO_IMAGES), async (request, response, next) => {
  const files = request.files ?? []
  if (!files.length) return response.status(400).json({ message: 'Choose at least one JPG, PNG or WebP image.' })

  const writtenFiles = []
  let client
  try {
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock($1)', [20261209])
    const { rows: countRows } = await client.query('SELECT COUNT(*)::integer AS count FROM homepage_hero_images')
    const availableSlots = MAX_HERO_IMAGES - countRows[0].count
    if (files.length > availableSlots) {
      await client.query('ROLLBACK')
      return response.status(409).json({
        message: availableSlots > 0
          ? `Only ${availableSlots} hero image slot${availableSlots === 1 ? '' : 's'} remaining.`
          : 'All 3 hero image slots are filled. Delete one before uploading another.',
      })
    }

    const heroImages = []
    for (const file of files) {
      const fileName = `${crypto.randomUUID()}.webp`
      const outputPath = path.join(config.uploadDirectory, fileName)
      await sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 })
        .rotate()
        .resize({ width: 2400, height: 1600, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 90 })
        .toFile(outputPath)
      writtenFiles.push(outputPath)
      const fileSize = (await fs.stat(outputPath)).size
      const { rows } = await client.query(
        `INSERT INTO homepage_hero_images (file_name, original_name, file_size)
         VALUES ($1, $2, $3)
         RETURNING id, file_name, created_at`,
        [fileName, file.originalname, fileSize],
      )
      heroImages.push(toHeroImage(rows[0]))
    }
    await client.query('COMMIT')
    return response.status(201).json({ heroImages, limit: MAX_HERO_IMAGES })
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    await Promise.all(writtenFiles.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
    return next(error)
  } finally {
    client?.release()
  }
})

router.delete('/admin/hero-images/:id', authenticateAdmin, async (request, response, next) => {
  try {
    const { rows } = await pool.query(
      'DELETE FROM homepage_hero_images WHERE id = $1 RETURNING file_name',
      [request.params.id],
    )
    if (!rows.length) return response.status(404).json({ message: 'Hero image not found.' })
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
    if (error.code === 'LIMIT_FILE_SIZE') return response.status(400).json({ message: 'Hero images must be 10 MB or smaller.' })
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') return response.status(400).json({ message: 'Upload no more than 3 hero images at once.' })
    return response.status(400).json({ message: error.message })
  }
  if (error?.message === 'Only JPG, PNG and WebP images are allowed.') {
    return response.status(400).json({ message: error.message })
  }
  return next(error)
})

export { router as heroImagesRouter }
