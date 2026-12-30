import { personalClassesRouter } from './routes/personalClasses.js'
import { staffRouter } from './routes/staff.js'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import cookieParser from 'cookie-parser'
import express from 'express'
import rateLimit from 'express-rate-limit'
import helmet from 'helmet'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import sharp from 'sharp'
import { config } from './config.js'
import { pool } from './db.js'
import { cleanTranslations, legacyValue } from './localizedContent.js'
import { ADMIN_COOKIE_NAME, authenticateAdmin } from './middleware/authenticateAdmin.js'
import { activitiesRouter } from './routes/activities.js'
import { adminUsersRouter } from './routes/adminUsers.js'
import { appointmentsRouter } from './routes/appointments.js'
import { adsRouter } from './routes/ads.js'
import { classesRouter } from './routes/classes.js'
import { classRecordingsRouter } from './routes/classRecordings.js'
import { contentTranslationsRouter } from './routes/contentTranslations.js'
import { contributionsRouter } from './routes/contributions.js'
import { donationsRouter } from './routes/donations.js'
import { deekshaRouter } from './routes/deeksha.js'
import { entryPopupRouter } from './routes/entryPopup.js'
import { heroImagesRouter } from './routes/heroImages.js'
import { quotesRouter } from './routes/quotes.js'
import { spiritualImageRouter } from './routes/spiritualImage.js'
import { submissionsRouter } from './routes/submissions.js'
import { userAuthRouter } from './routes/userAuth.js'
import { userDashboardRouter } from './routes/userDashboard.js'

const allowedMimeTypes = new Set(['image/jpeg', 'image/png', 'image/webp'])
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxUploadBytes, files: 20 },
  fileFilter: (_request, file, callback) => {
    callback(allowedMimeTypes.has(file.mimetype) ? null : new Error('Only JPG, PNG and WebP images are allowed.'), allowedMimeTypes.has(file.mimetype))
  },
})

const credentialSyncLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many credential synchronization requests.' },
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

async function isValidAdminLogin(username, password) {
  const normalizedUsername = String(username ?? '').trim()
  const { rows } = await pool.query(
    'SELECT username, password_hash, password_salt FROM admin_credentials WHERE lower(username) = lower($1)',
    [normalizedUsername],
  )
  if (!rows[0]) {
    return safeEqual(normalizedUsername, config.adminUsername) && safeEqual(password, config.adminPassword)
      ? config.adminUsername
      : null
  }
  const candidateHash = await derivePasswordHash(String(password), rows[0].password_salt)
  return safeEqual(candidateHash, rows[0].password_hash) ? rows[0].username : null
}

function credentialSyncAuthorized(request) {
  const authorization = String(request.get('authorization') ?? '')
  const prefix = 'Bearer '
  if (!authorization.startsWith(prefix) || config.credentialSyncSecret.length < 32) return false
  return safeEqual(authorization.slice(prefix.length), config.credentialSyncSecret)
}

function hasControlCharacters(value) {
  return Array.from(value).some((character) => {
    const codePoint = character.codePointAt(0)
    return codePoint < 32 || codePoint === 127
  })
}

function validateAdminCredentialInput(body) {
  const username = String(body?.username ?? '').trim()
  const previousUsername = String(body?.previousUsername ?? '').trim()
  const password = body?.password == null ? '' : String(body.password)
  if (username.length < 3 || username.length > 120 || hasControlCharacters(username)) {
    throw Object.assign(new Error('Enter a valid admin username with 3 to 120 characters.'), { status: 400 })
  }
  if (previousUsername && (previousUsername.length > 120 || hasControlCharacters(previousUsername))) {
    throw Object.assign(new Error('The previous admin username is invalid.'), { status: 400 })
  }
  if (password && (password.length < 12 || password.length > 256)) {
    throw Object.assign(new Error('The admin password must contain 12 to 256 characters.'), { status: 400 })
  }
  return { username, previousUsername: previousUsername || username, password }
}

async function upsertAdminCredential({ username, previousUsername, password }) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const existing = await client.query(
      'SELECT username, password_hash, password_salt FROM admin_credentials WHERE lower(username) = lower($1) FOR UPDATE',
      [previousUsername],
    )
    if (!existing.rows[0] && !password) {
      throw Object.assign(new Error('A password is required when creating a new admin user.'), { status: 400 })
    }
    const conflict = await client.query(
      'SELECT username FROM admin_credentials WHERE lower(username) = lower($1) AND lower(username) <> lower($2)',
      [username, previousUsername],
    )
    if (conflict.rows[0]) {
      throw Object.assign(new Error('That admin username already exists.'), { status: 409 })
    }
    const passwordSalt = password ? crypto.randomBytes(16).toString('hex') : existing.rows[0].password_salt
    const passwordHash = password ? await derivePasswordHash(password, passwordSalt) : existing.rows[0].password_hash
    if (existing.rows[0]) {
      await client.query(
        `UPDATE admin_credentials
         SET username = $1, password_hash = $2, password_salt = $3, updated_at = NOW()
         WHERE username = $4`,
        [username, passwordHash, passwordSalt, existing.rows[0].username],
      )
    } else {
      await client.query(
        `INSERT INTO admin_credentials (username, password_hash, password_salt, updated_at)
         VALUES ($1, $2, $3, NOW())`,
        [username, passwordHash, passwordSalt],
      )
    }
    await client.query('COMMIT')
    return username
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

async function deleteAdminCredential(username) {
  const { rows } = await pool.query(
    'DELETE FROM admin_credentials WHERE lower(username) = lower($1) RETURNING username',
    [username],
  )
  return rows[0]?.username ?? null
}

function toPhoto(row) {
  return {
    id: String(row.id),
    categoryId: row.category_id,
    src: `/uploads/${row.file_name}`,
    alt: row.alt_text,
    translations: row.translations || {},
    width: row.width,
    height: row.height,
    createdAt: row.created_at,
  }
}

function extractYouTubeId(value) {
  let parsedUrl
  try {
    parsedUrl = new URL(String(value).trim())
  } catch {
    return null
  }

  const hostname = parsedUrl.hostname.toLowerCase().replace(/^www\./, '')
  let videoId = null
  if (hostname === 'youtu.be') {
    videoId = parsedUrl.pathname.split('/').filter(Boolean)[0]
  } else if (hostname === 'youtube.com' || hostname === 'm.youtube.com') {
    if (parsedUrl.pathname === '/watch') videoId = parsedUrl.searchParams.get('v')
    else {
      const [type, id] = parsedUrl.pathname.split('/').filter(Boolean)
      if (['embed', 'shorts', 'live'].includes(type)) videoId = id
    }
  }

  return /^[A-Za-z0-9_-]{11}$/.test(videoId ?? '') ? videoId : null
}

function toVideo(row) {
  return {
    id: String(row.id),
    youtubeId: row.youtube_id,
    title: row.title,
    translations: row.translations || {},
    url: `https://www.youtube.com/watch?v=${row.youtube_id}`,
    embedUrl: `https://www.youtube-nocookie.com/embed/${row.youtube_id}`,
    thumbnail: `https://i.ytimg.com/vi/${row.youtube_id}/hqdefault.jpg`,
    createdAt: row.created_at,
  }
}

export async function createApp() {
  await fs.mkdir(config.uploadDirectory, { recursive: true })
  await fs.mkdir(config.registrationPaymentDirectory, { recursive: true })

  const app = express()
  app.disable('x-powered-by')
  app.set('trust proxy', 1)
  app.use(helmet({
    crossOriginResourcePolicy: { policy: 'same-site' },
    contentSecurityPolicy: {
      directives: {
        imgSrc: ["'self'", 'data:', 'https://i.ytimg.com'],
        frameSrc: ["'self'", 'https://www.youtube-nocookie.com'],
      },
    },
  }))
  app.use(express.json({
    limit: '100kb',
    verify: (request, _response, buffer) => {
      if (['/api/razorpay/webhook', '/api/whatsapp/webhook'].includes(request.path)) request.rawBody = Buffer.from(buffer)
    },
  }))
  app.use(cookieParser())
  app.use('/uploads/registration-payments', (_request, response) => response.status(404).end())
  // Private class recordings live in a dot directory on the persistent uploads volume.
  app.use('/uploads', express.static(config.uploadDirectory, { dotfiles: 'deny', immutable: true, maxAge: '30d', fallthrough: false }))
  app.use('/api', personalClassesRouter)
  app.use('/api', staffRouter)
  app.use('/api', classRecordingsRouter)
  app.use('/api', activitiesRouter)
  app.use('/api', adminUsersRouter)
  app.use('/api', appointmentsRouter)
  app.use('/api', adsRouter)
  app.use('/api', classesRouter)
  app.use('/api', contentTranslationsRouter)
  app.use('/api', contributionsRouter)
  app.use('/api', donationsRouter)
  app.use('/api', deekshaRouter)
  app.use('/api', entryPopupRouter)
  app.use('/api', heroImagesRouter)
  app.use('/api', quotesRouter)
  app.use('/api', spiritualImageRouter)
  app.use('/api', submissionsRouter)
  app.use('/api', userAuthRouter)
  app.use('/api', userDashboardRouter)

  app.get('/api/health', async (_request, response, next) => {
    try {
      await pool.query('SELECT 1')
      response.json({ status: 'ok' })
    } catch (error) {
      next(error)
    }
  })

  app.post('/api/internal/admin-credentials', credentialSyncLimiter, async (request, response, next) => {
    if (!credentialSyncAuthorized(request)) {
      return response.status(401).json({ message: 'Credential synchronization is not authorized.' })
    }
    try {
      const values = validateAdminCredentialInput(request.body)
      const username = await upsertAdminCredential(values)
      return response.status(200).json({ ok: true, username })
    } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      return next(error)
    }
  })

  app.delete('/api/internal/admin-credentials', credentialSyncLimiter, async (request, response, next) => {
    if (!credentialSyncAuthorized(request)) {
      return response.status(401).json({ message: 'Credential synchronization is not authorized.' })
    }
    try {
      const { username } = validateAdminCredentialInput(request.body)
      if (username.toLowerCase() === config.adminUsername.toLowerCase()) {
        return response.status(409).json({ message: 'The built-in Brahmam administrator cannot be deleted from Pranix Tech.' })
      }
      const deletedUsername = await deleteAdminCredential(username)
      return response.status(200).json({ ok: true, username: deletedUsername || username, deleted: Boolean(deletedUsername) })
    } catch (error) {
      if (error.status) return response.status(error.status).json({ message: error.message })
      return next(error)
    }
  })

  app.get('/api/categories', async (_request, response, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, label, description FROM photo_categories ORDER BY sort_order, label',
      )
      response.json({ categories: rows })
    } catch (error) {
      next(error)
    }
  })

  app.get('/api/photos', async (request, response, next) => {
    try {
      const parameters = []
      let where = ''
      if (request.query.category) {
        parameters.push(request.query.category)
        where = 'WHERE category_id = $1'
      }
      const { rows } = await pool.query(
        `SELECT id, category_id, file_name, alt_text, translations, width, height, created_at
         FROM photos ${where} ORDER BY created_at DESC, id DESC`,
        parameters,
      )
      response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      response.json({ photos: rows.map(toPhoto) })
    } catch (error) {
      next(error)
    }
  })

  app.get('/api/videos', async (_request, response, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, youtube_id, title, translations, created_at FROM youtube_videos ORDER BY created_at DESC, id DESC',
      )
      response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      response.json({ videos: rows.map(toVideo) })
    } catch (error) {
      next(error)
    }
  })

  app.get('/api/home-videos', async (_request, response, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, youtube_id, title, translations, created_at FROM homepage_youtube_videos ORDER BY created_at DESC, id DESC LIMIT 4',
      )
      response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      response.json({ videos: rows.map(toVideo) })
    } catch (error) {
      next(error)
    }
  })

  app.get('/api/guru-interviews', async (_request, response, next) => {
    try {
      const { rows } = await pool.query(
        'SELECT id, youtube_id, title, translations, created_at FROM guru_interview_videos ORDER BY created_at DESC, id DESC LIMIT 3',
      )
      response.set('Cache-Control', 'no-store, no-cache, must-revalidate')
      response.json({ videos: rows.map(toVideo) })
    } catch (error) {
      next(error)
    }
  })

  app.post('/api/admin/login', async (request, response, next) => {
    const { username = '', password = '' } = request.body ?? {}
    try {
      const authenticatedUsername = await isValidAdminLogin(username, password)
      if (!authenticatedUsername) return response.status(401).json({ message: 'Invalid username or password.' })

      const token = jwt.sign({ username: authenticatedUsername, role: 'admin' }, config.jwtSecret, {
        algorithm: 'HS256',
        issuer: 'brahmam-foundation',
        audience: 'brahmam-admin',
        expiresIn: '8h',
      })

      response.cookie(ADMIN_COOKIE_NAME, token, {
        httpOnly: true,
        secure: config.cookieSecure,
        sameSite: 'strict',
        maxAge: 8 * 60 * 60 * 1000,
        path: '/',
      })
      return response.json({ admin: { username: authenticatedUsername } })
    } catch (error) {
      return next(error)
    }
  })

  app.post('/api/admin/logout', (_request, response) => {
    response.clearCookie(ADMIN_COOKIE_NAME, { path: '/' })
    response.status(204).end()
  })

  app.get('/api/admin/session', authenticateAdmin, (request, response) => {
    response.json({ admin: { username: request.admin.username } })
  })

  app.post('/api/admin/photos', authenticateAdmin, upload.array('images', 20), async (request, response, next) => {
    const files = request.files ?? []
    const categoryId = String(request.body.categoryId ?? '')
    const translations = cleanTranslations(request.body?.translations, { alt: { maxLength: 240 } })
    const writtenFiles = []
    let client

    if (files.length === 0) return response.status(400).json({ message: 'Select at least one image.' })
    if (!translations) return response.status(400).json({ message: 'Enter valid English and Tamil image descriptions, or leave both empty.' })

    try {
      const category = await pool.query('SELECT id, label FROM photo_categories WHERE id = $1', [categoryId])
      if (category.rowCount === 0) return response.status(400).json({ message: 'Choose a valid photo category.' })

      client = await pool.connect()
      await client.query('BEGIN')
      const insertedPhotos = []
      for (const [index, file] of files.entries()) {
        const fileName = `${crypto.randomUUID()}.webp`
        const outputPath = path.join(config.uploadDirectory, fileName)
        const image = sharp(file.buffer, { failOn: 'error', limitInputPixels: 50_000_000 })
          .rotate()
          .resize({ width: 2400, height: 2400, fit: 'inside', withoutEnlargement: true })
          .webp({ quality: 86 })
        const metadata = await image.toFile(outputPath)
        writtenFiles.push(outputPath)

        const fallbackAlt = `${category.rows[0].label} gallery image ${index + 1}`
        const imageTranslations = translations || { en: { alt: fallbackAlt }, ta: { alt: fallbackAlt } }
        const imageAlt = legacyValue(imageTranslations, 'alt', fallbackAlt)
        const { rows } = await client.query(
          `INSERT INTO photos (category_id, file_name, original_name, alt_text, translations, width, height, file_size)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
           RETURNING id, category_id, file_name, alt_text, translations, width, height, created_at`,
          [categoryId, fileName, file.originalname, imageAlt, JSON.stringify(imageTranslations), metadata.width, metadata.height, metadata.size],
        )
        insertedPhotos.push(toPhoto(rows[0]))
      }

      await client.query('COMMIT')
      return response.status(201).json({ photos: insertedPhotos })
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => undefined)
      await Promise.all(writtenFiles.map((filePath) => fs.unlink(filePath).catch(() => undefined)))
      return next(error)
    } finally {
      client?.release()
    }
  })

  app.delete('/api/admin/photos/:id', authenticateAdmin, async (request, response, next) => {
    try {
      const { rows } = await pool.query('DELETE FROM photos WHERE id = $1 RETURNING file_name', [request.params.id])
      if (rows.length === 0) return response.status(404).json({ message: 'Photo not found.' })

      await fs.unlink(path.join(config.uploadDirectory, rows[0].file_name)).catch((error) => {
        if (error.code !== 'ENOENT') throw error
      })
      return response.status(204).end()
    } catch (error) {
      return next(error)
    }
  })

  app.post('/api/admin/videos', authenticateAdmin, async (request, response, next) => {
    const youtubeId = extractYouTubeId(request.body?.url)
    const translations = cleanTranslations(request.body?.translations, { title: { required: true, maxLength: 160 } })
    const title = legacyValue(translations, 'title')
    if (!youtubeId) return response.status(400).json({ message: 'Enter a valid YouTube video link.' })
    if (!title) return response.status(400).json({ message: 'Enter a title for the video.' })

    try {
      const { rows } = await pool.query(
        `INSERT INTO youtube_videos (youtube_id, title, translations)
         VALUES ($1, $2, $3::jsonb)
         RETURNING id, youtube_id, title, translations, created_at`,
        [youtubeId, title, JSON.stringify(translations)],
      )
      return response.status(201).json({ video: toVideo(rows[0]) })
    } catch (error) {
      if (error.code === '23505') return response.status(409).json({ message: 'This YouTube video is already in the gallery.' })
      return next(error)
    }
  })

  app.delete('/api/admin/videos/:id', authenticateAdmin, async (request, response, next) => {
    try {
      const result = await pool.query('DELETE FROM youtube_videos WHERE id = $1', [request.params.id])
      if (result.rowCount === 0) return response.status(404).json({ message: 'Video not found.' })
      return response.status(204).end()
    } catch (error) {
      return next(error)
    }
  })

  app.post('/api/admin/home-videos', authenticateAdmin, async (request, response, next) => {
    const youtubeId = extractYouTubeId(request.body?.url)
    const translations = cleanTranslations(request.body?.translations, { title: { required: true, maxLength: 160 } })
    const title = legacyValue(translations, 'title')
    if (!youtubeId) return response.status(400).json({ message: 'Enter a valid YouTube video link.' })
    if (!title) return response.status(400).json({ message: 'Enter a title for the video.' })

    let client
    try {
      client = await pool.connect()
      await client.query('BEGIN')
      await client.query('LOCK TABLE homepage_youtube_videos IN EXCLUSIVE MODE')
      const countResult = await client.query('SELECT COUNT(*)::integer AS total FROM homepage_youtube_videos')
      if (countResult.rows[0].total >= 4) {
        await client.query('ROLLBACK')
        return response.status(409).json({ message: 'The homepage already has four videos. Delete one before adding another.' })
      }

      const { rows } = await client.query(
        `INSERT INTO homepage_youtube_videos (youtube_id, title, translations)
         VALUES ($1, $2, $3::jsonb)
         RETURNING id, youtube_id, title, translations, created_at`,
        [youtubeId, title, JSON.stringify(translations)],
      )
      await client.query('COMMIT')
      return response.status(201).json({ video: toVideo(rows[0]) })
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => undefined)
      if (error.code === '23505') return response.status(409).json({ message: 'This YouTube video is already on the homepage.' })
      return next(error)
    } finally {
      client?.release()
    }
  })

  app.delete('/api/admin/home-videos/:id', authenticateAdmin, async (request, response, next) => {
    try {
      const result = await pool.query('DELETE FROM homepage_youtube_videos WHERE id = $1', [request.params.id])
      if (result.rowCount === 0) return response.status(404).json({ message: 'Homepage video not found.' })
      return response.status(204).end()
    } catch (error) {
      return next(error)
    }
  })

  app.post('/api/admin/guru-interviews', authenticateAdmin, async (request, response, next) => {
    const youtubeId = extractYouTubeId(request.body?.url)
    const translations = cleanTranslations(request.body?.translations, { title: { required: true, maxLength: 160 } })
    const title = legacyValue(translations, 'title')
    if (!youtubeId) return response.status(400).json({ message: 'Enter a valid YouTube video link.' })
    if (!title) return response.status(400).json({ message: 'Enter a title for the interview.' })

    let client
    try {
      client = await pool.connect()
      await client.query('BEGIN')
      await client.query('LOCK TABLE guru_interview_videos IN EXCLUSIVE MODE')
      const countResult = await client.query('SELECT COUNT(*)::integer AS total FROM guru_interview_videos')
      if (countResult.rows[0].total >= 3) {
        await client.query('ROLLBACK')
        return response.status(409).json({ message: 'Three Guru interview videos are already published. Delete one before adding another.' })
      }
      const { rows } = await client.query(
        `INSERT INTO guru_interview_videos (youtube_id, title, translations)
         VALUES ($1, $2, $3::jsonb)
         RETURNING id, youtube_id, title, translations, created_at`,
        [youtubeId, title, JSON.stringify(translations)],
      )
      await client.query('COMMIT')
      return response.status(201).json({ video: toVideo(rows[0]) })
    } catch (error) {
      if (client) await client.query('ROLLBACK').catch(() => undefined)
      if (error.code === '23505') return response.status(409).json({ message: 'This interview is already published.' })
      return next(error)
    } finally {
      client?.release()
    }
  })

  app.delete('/api/admin/guru-interviews/:id', authenticateAdmin, async (request, response, next) => {
    try {
      const result = await pool.query('DELETE FROM guru_interview_videos WHERE id = $1', [request.params.id])
      if (result.rowCount === 0) return response.status(404).json({ message: 'Guru interview not found.' })
      return response.status(204).end()
    } catch (error) {
      return next(error)
    }
  })

  app.use((error, _request, response, next) => {
    void next
    console.error(error)
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE' ? 'Each image must be 10 MB or smaller.' : error.message
      return response.status(400).json({ message })
    }
    if (error.message?.startsWith('Only JPG')) return response.status(400).json({ message: error.message })
    if (error.statusCode) return response.status(error.statusCode).json({ message: error.message })
    return response.status(500).json({ message: 'An unexpected server error occurred.' })
  })

  return app
}
