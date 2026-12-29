import { registerRecordingUploads, takeRecording } from '../recordingUpload.js'
import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import rateLimit from 'express-rate-limit'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import sharp from 'sharp'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser } from '../middleware/authenticateUser.js'
import { deleteRecording } from '../recordingCleanup.js'
import { hasFastStart, hasHls, mediaDirectory } from '../recordingMedia.js'
import {
  activeRecording, canCheckout, confirmRecordingPayment, coversVideo, hasCode, sessionGrant, startRecordingPayment,
} from '../recordingPayments.js'
import { feeFromSubunits } from '../registrationCurrency.js'

export const classRecordingsRouter = Router()
const router = classRecordingsRouter
const directory = path.join(config.uploadDirectory, '.class-recordings')
const probe = promisify(execFile)
const formats = new Map([['video/mp4', 'mp4'], ['video/webm', 'webm']])
const coverFormats = new Map([['image/jpeg', 'jpeg'], ['image/png', 'png'], ['image/webp', 'webp']])
const maxCoverBytes = 5 * 1024 * 1024
const upload = multer({
  storage: multer.diskStorage({
    destination(_req, _file, done) {
      fs.mkdir(directory, { recursive: true, mode: 0o700 }).then(() => done(null, directory), done)
    },
    filename(_req, file, done) {
      done(null, randomUUID() + '.' + (file.fieldname === 'cover' ? 'webp' : formats.get(file.mimetype)))
    },
  }),
  limits: { files: 2, fileSize: 200 * 1024 * 1024, fields: 4, fieldSize: 1024 },
  fileFilter(_req, file, done) {
    const allowed = file.fieldname === 'cover' ? coverFormats : formats
    if (!allowed.has(file.mimetype)) return done(new multer.MulterError('LIMIT_UNEXPECTED_FILE', file.fieldname))
    done(null, true)
  },
}).fields([{ name: 'video', maxCount: 1 }, { name: 'cover', maxCount: 1 }])

async function encodeCover(file) {
  if (file.size > maxCoverBytes) return null
  try {
    const image = sharp(file.path, { failOn: 'error', limitInputPixels: 50_000_000 })
    const { format } = await image.metadata()
    if (format !== coverFormats.get(file.mimetype)) return null
    return await image.rotate().resize({ width: 1600, height: 900, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85 }).toBuffer()
  } catch {
    return null
  }
}

async function isVideo(file) {
  // Restrict the demuxer and protocols so a disguised playlist cannot request other resources.
  try {
    const { stdout } = await probe('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-f', file.mimetype === 'video/mp4' ? 'mov' : 'matroska',
      '-select_streams', 'V:0', '-show_entries', 'stream=codec_type', '-of', 'json', file.path,
    ], { timeout: 15000 })
    return JSON.parse(stdout).streams?.[0]?.codec_type === 'video'
  } catch (error) {
    if (error.code === 'ENOENT') throw error
    return false
  }
}

function validateId(_req, res, next, id) {
  if (!/^[1-9]\d{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) return res.sendStatus(404)
  next()
}
for (const key of ['classId', 'recordingId']) router.param(key, validateId)

router.use(['/class-recordings', '/admin/class-recordings'], (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

router.use('/class-recordings', authenticateUser, (req, res, next) => {
  if (!req.user.googleLinked) {
    return res.status(403).json({ code: 'GOOGLE_REQUIRED', message: 'Continue with Google to access class recordings.' })
  }
  next()
})

const codeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait 15 minutes before trying again.' },
})
const cookieName = 'recording_access'
// Each signed grant pairs a recording with its current class offer. Never accept the
// old unsigned, class-wide cookies or carry a grant over to a different account.
const maxGrants = 32
const grantLifetime = 30 * 24 * 60 * 60
function grantClaims(req) {
  return { issuer: 'brahmam-foundation', audience: 'brahmam-recording-access', subject: String(req.user.id) }
}
function recordingGrants(req) {
  const token = req.cookies[cookieName]
  if (typeof token !== 'string') return []
  try {
    const { grants } = jwt.verify(token, config.jwtSecret, { ...grantClaims(req), algorithms: ['HS256'] })
    return grants
  } catch (error) {
    if (error instanceof jwt.JsonWebTokenError) return []
    throw error
  }
}
function accessId(req, recordingId) {
  return recordingGrants(req).find(([id]) => id === recordingId)?.[1] ?? null
}

router.post('/class-recordings/access', codeLimit, async (req, res) => {
  const code = String(req.body?.code ?? '').toUpperCase().replace(/[\s-]/g, '')
  const { classId, recordingId } = req.body ?? {}
  if (![classId, recordingId].every(id => typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id)) || !/^[0-9A-F]{16}$/.test(code)) {
    return res.status(400).json({ message: 'Choose a session and enter its class access code.' })
  }
  const { rows: [offer] } = await pool.query(
    `SELECT o.access_id FROM recording_offers o JOIN upcoming_classes c ON c.id = o.class_id
     JOIN class_recordings v ON v.class_id = c.id
     WHERE o.code = $1 AND o.class_id::text = $2 AND v.id::text = $3 AND v.price_inr IS NOT NULL
       AND o.expires_at > clock_timestamp() AND ${activeRecording}`, [code, classId, recordingId],
  )
  if (!offer) return res.status(400).json({ message: 'This code is invalid or expired for the selected class.' })
  // The shareable code never travels in a return URL or client-side storage.
  const others = recordingGrants(req).filter(([id]) => id !== recordingId)
  const grants = [[recordingId, offer.access_id], ...others].slice(0, maxGrants)
  const token = jwt.sign({ grants }, config.jwtSecret, { ...grantClaims(req), expiresIn: grantLifetime })
  res.cookie(cookieName, token, {
    path: '/api/class-recordings', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure,
    // An admin can extend a live code. The cookie must not expire at the old deadline.
    maxAge: grantLifetime * 1000,
  })
  res.sendStatus(204)
})

function withFee(order) {
  return { ...order, feeAmount: feeFromSubunits(order.amount, order.currency) }
}

const orderFields = `p.order_id AS "orderId", p.payment_id AS "paymentId", p.amount, p.currency,
  p.recording_id AS "recordingId", p.recording_title AS "recordingTitle",
  p.created_at AS "createdAt", p.paid_at AS "paidAt"`
const classFields = `c.id AS "classId", c.title AS "classTitle", c.translations->'ta'->>'title' AS "classTitleTa"`
const videoFields = `v.id AS "recordingId", v.title AS "recordingTitle", v.delete_at AS "deleteAt",
  CASE WHEN v.cover_file_name IS NOT NULL THEN '/api/class-recordings/' || v.id || '/cover' END AS "coverUrl"`
const videoJoins = `FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
  LEFT JOIN recording_offers o ON o.class_id = c.id`
const entitled = `(${sessionGrant} OR EXISTS (SELECT 1 FROM recording_orders p WHERE ${coversVideo}
  AND p.user_id = $1 AND p.paid_at IS NOT NULL))`
const free = `(${hasCode} AND v.price_inr = 0)`

// Never disclose prices or distinguish paid and free offers in the catalog.
router.get('/class-recordings/catalog', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${classFields}, COALESCE(o.category, '') AS category,
            CASE WHEN c.deleted_at IS NULL THEN '/uploads/' || c.file_name END AS poster,
            ${videoFields}, o.expires_at AS "expiresAt", COALESCE(o.expires_at > clock_timestamp(), false) AS available,
            ${entitled} AS purchased, v.price_inr IS NOT NULL AS configured
     ${videoJoins} WHERE ${activeRecording}
     ORDER BY v.created_at DESC, v.id DESC`, [req.user.id],
  )
  const classes = new Map()
  for (const { recordingId, recordingTitle, coverUrl, deleteAt, purchased, configured, ...course } of rows) {
    if (!classes.has(course.classId)) classes.set(course.classId, { ...course, sessions: [] })
    classes.get(course.classId).sessions.push({ recordingId, recordingTitle, coverUrl, deleteAt, purchased, configured })
  }
  res.json({ serverNow: Date.now(), classes: [...classes.values()], viewer: String(req.user.id) })
})

router.get('/class-recordings/purchases', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${orderFields}, ${classFields}, videos.available, videos.deadline AS "deleteAt"
     FROM recording_orders p JOIN upcoming_classes c ON c.id = p.class_id
     CROSS JOIN LATERAL (
       SELECT COUNT(*) > 0 AS available,
              CASE WHEN COUNT(*) = COUNT(v.delete_at) THEN MAX(v.delete_at) END AS deadline
       FROM class_recordings v WHERE ${coversVideo} AND ${activeRecording}
     ) videos
     WHERE p.user_id = $1 ORDER BY p.created_at DESC`, [req.user.id],
  )
  res.json({ serverNow: Date.now(), orders: rows.map(withFee) })
})

// Only a historical class pass can return multiple videos. A code alone opens checkout for paid sessions.
router.get('/class-recordings', async (req, res) => {
  const { purchase, classId, recordingId } = req.query
  if (!purchase && (!classId || !recordingId)) return res.status(403).json({ message: 'Choose a session.' })
  const { rows } = await pool.query(
    `SELECT ${classFields}, ${videoFields}, v.file_name, v.created_at AS "createdAt", o.expires_at AS "expiresAt",
            ${entitled} AS purchased, COALESCE(${free}, false) AS unlocked, v.price_inr AS "priceInr",
            (SELECT country FROM user_accounts WHERE id = $1) AS country,
            (SELECT p.order_id FROM recording_orders p WHERE p.user_id = $1 AND p.recording_id = v.id
             ORDER BY p.created_at DESC LIMIT 1) AS "orderId"
     ${videoJoins}
     WHERE ${activeRecording} AND (
       ($3::text IS NULL AND c.id::text = $4 AND v.id::text = $5 AND (${canCheckout} OR ${free} OR ${entitled}))
       OR EXISTS (SELECT 1 FROM recording_orders p WHERE p.order_id = $3 AND p.user_id = $1
                  AND p.paid_at IS NOT NULL AND ${coversVideo})
     ) ORDER BY v.created_at DESC, v.id DESC`,
    [req.user.id, accessId(req, recordingId), purchase ?? null, classId ?? null, recordingId ?? null],
  )
  if (!rows.length) return res.status(403).json({ message: 'Select an available session or paid order.' })
  const recordings = await Promise.all(rows.filter(v => v.purchased || v.unlocked).map(async v => {
    const base = '/api/class-recordings/' + v.recordingId
    const [fast, adaptive] = await Promise.all([hasFastStart(v.file_name), hasHls(v.file_name)])
    return {
      id: v.recordingId, title: v.recordingTitle, coverUrl: v.coverUrl, createdAt: v.createdAt, deleteAt: v.deleteAt,
      // Keep byte ranges on the same version when a conversion finishes during playback.
      videoUrl: base + (fast ? '/video' : '/video?original=1'),
      hlsUrl: adaptive ? base + '/hls/master.m3u8' : null,
    }
  }))
  const course = { ...rows[0], playable: recordings.length > 0 }
  delete course.file_name
  res.json({ serverNow: Date.now(), course, recordings, viewer: String(req.user.id) })
})

router.post('/class-recordings/order', async (req, res) => {
  res.json(await startRecordingPayment(req.user.id, accessId(req, req.body?.recordingId), req.body))
})

router.post('/class-recordings/confirm', async (req, res) => {
  res.json(await confirmRecordingPayment(req.user.id, req.body))
})

async function stream(req, res, row) {
  if (!row) return res.sendStatus(404)
  const asset = req.params.asset
  if (asset !== undefined) {
    // Never resolve a client-supplied path or serve intermediate encoder files.
    if (!/^(?:master\.m3u8|\d{1,4}p(?:\.m3u8|-\d{5}\.ts))$/.test(asset)) return res.sendStatus(404)
    res.set('Content-Type', asset.endsWith('.ts') ? 'video/mp2t' : 'application/vnd.apple.mpegurl')
    return res.sendFile(asset, { root: path.join(mediaDirectory(row.file_name), 'hls'), cacheControl: false, lastModified: false })
  }
  if (req.query.original !== '1' && await hasFastStart(row.file_name)) {
    return res.sendFile('faststart.mp4', { root: mediaDirectory(row.file_name), cacheControl: false, lastModified: false })
  }
  res.sendFile(row.file_name, { root: directory, cacheControl: false, lastModified: false })
}

// Revalidate each playlist, segment and range, including after code expiry or deletion.
router.get(['/class-recordings/:recordingId/video', '/class-recordings/:recordingId/hls/:asset'], async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.file_name ${videoJoins} WHERE v.id = $3 AND ${activeRecording} AND (${entitled} OR ${free})`,
    [req.user.id, accessId(req, req.params.recordingId), req.params.recordingId],
  )
  return stream(req, res, rows[0])
})

router.use('/admin/class-recordings', authenticateAdmin)

// A signed-in viewer may see the cover before checkout. Never serve a video on this route.
router.get(['/class-recordings/:recordingId/cover', '/admin/class-recordings/:recordingId/cover'], async (req, res) => {
  const { rows: [row] } = await pool.query(
    `SELECT v.cover_file_name FROM class_recordings v WHERE v.id = $1 AND ${activeRecording}`, [req.params.recordingId],
  )
  if (!/^[\w-]+\.webp$/.test(row?.cover_file_name)) return res.sendStatus(404)
  res.sendFile(row.cover_file_name, { root: directory, cacheControl: false, lastModified: false })
})

router.get('/admin/class-recordings', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, title, deleted_at IS NOT NULL AS archived
     FROM upcoming_classes ORDER BY archived, created_at DESC, id DESC`,
  )
  res.json({ classes: rows })
})

const classPath = '/admin/class-recordings/classes/:classId'
const adminVideoFields = `id, title, price_inr AS "priceInr", created_at AS "createdAt", delete_at AS "deleteAt",
  CASE WHEN cover_file_name IS NOT NULL THEN '/api/admin/class-recordings/' || id || '/cover' END AS "coverUrl"`
router.get(classPath, async (req, res) => {
  const params = [req.params.classId]
  const { rows: [course] } = await pool.query('SELECT id FROM upcoming_classes WHERE id = $1', params)
  if (!course) return res.status(404).json({ message: 'Class not found.' })
  const { rows: [offer] } = await pool.query(
    `SELECT code, category, expires_at AS "expiresAt"
     FROM recording_offers WHERE class_id = $1`, params,
  )
  const { rows: orders } = await pool.query(
    `SELECT ${orderFields}, u.full_name AS name, u.registration_code AS "registrationCode", u.email, u.phone, u.id AS "userId"
     FROM recording_orders p JOIN user_accounts u ON u.id = p.user_id
     WHERE p.class_id = $1 ORDER BY p.created_at DESC`, params,
  )
  const recordings = await pool.query(
    `SELECT ${adminVideoFields} FROM class_recordings v
     WHERE class_id = $1 AND ${activeRecording} ORDER BY created_at DESC, id DESC`, params,
  )
  res.json({ serverNow: Date.now(), offer: offer || null, orders: orders.map(withFee), recordings: recordings.rows })
})

router.post('/admin/class-recordings/viewers', async (req, res) => {
  const search = typeof req.body?.search === 'string' ? req.body.search.trim() : ''
  if (!search || search.length > 320) return res.json({ viewers: [] })
  const { rows } = await pool.query(
    `SELECT id::text AS id, full_name AS name, registration_code AS "registrationCode", email FROM user_accounts
     WHERE NOT is_blocked AND NULLIF(firebase_uid, '') IS NOT NULL AND NULLIF(email, '') IS NOT NULL
       AND (strpos(lower(registration_code), lower($1)) > 0 OR strpos(lower(full_name), lower($1)) > 0 OR strpos(lower(email), lower($1)) > 0)
     ORDER BY lower(email) = lower($1) DESC, lower(full_name) = lower($1) DESC,
       starts_with(lower(email), lower($1)) DESC, lower(full_name), id LIMIT 8`,
    [search],
  )
  res.json({ viewers: rows })
})

const grantPath = classPath + '/sessions/:recordingId/grant'
async function recordingGrant(req, res) {
  const { classId, recordingId } = req.params
  const { email, userId } = req.body ?? {}
  const confirm = req.method === 'PUT'
  if (![classId, recordingId].every(id => /^[1-9]\d{0,17}$/.test(id))
    || typeof email !== 'string' || email.length > 320 || !email.trim()) {
    return res.status(400).json({ message: 'Choose a recording and enter the registered email.' })
  }
  const { rows: [account] } = await pool.query(
    `SELECT id, full_name AS name, registration_code AS "registrationCode", email, is_blocked, firebase_uid IS NOT NULL AS linked
     FROM user_accounts WHERE lower(email) = lower($1)`, [email.trim()],
  )
  if (!account) return res.status(404).json({ message: 'No account found. Ask the viewer to sign in with Google first.' })
  if (account.is_blocked || !account.linked) {
    return res.status(409).json({ message: account.is_blocked ? 'This account is blocked.' : 'Ask the viewer to sign in with Google first.' })
  }
  if ((confirm || userId !== undefined) && String(account.id) !== userId) return res.status(409).json({ message: 'Account changed. Check the email again.' })

  const params = [account.id, classId, recordingId]
  const { rows: [session] } = await pool.query(
    `SELECT ${entitled} AS allowed FROM class_recordings v
     WHERE v.class_id = $2 AND v.id = $3 AND ${activeRecording}`, params,
  )
  if (!session) return res.status(404).json({ message: 'Recording not found or expired.' })
  const viewer = { id: String(account.id), name: account.name, registrationCode: account.registrationCode, email: account.email }
  if (!confirm || session.allowed) return res.json({ viewer, alreadyAllowed: session.allowed })

  const result = await pool.query(
    `INSERT INTO recording_access_grants (user_id, recording_id, granted_by)
     SELECT u.id, v.id, $4 FROM user_accounts u CROSS JOIN class_recordings v
     WHERE u.id = $1 AND v.class_id = $2 AND v.id = $3 AND ${activeRecording}
       AND u.email = $5 AND NOT u.is_blocked AND u.firebase_uid IS NOT NULL
     ON CONFLICT (recording_id, user_id) DO NOTHING RETURNING granted_at`,
    [...params, req.admin.username || 'admin:' + req.admin.id, account.email],
  )
  if (!result.rows.length) return res.status(409).json({ message: 'Access or recording changed. Check again.' })
  res.json({ viewer, alreadyAllowed: false })
}
router.post(grantPath + '/preview', recordingGrant)
router.put(grantPath, recordingGrant)

// Require an unambiguous instant. The admin form converts the selected IST minute to ISO UTC.
function validExpiry(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:[0-5]\d)$/.test(value)) return false
  const day = value.slice(0, 10)
  return Date.parse(value) > Date.now() && new Date(day).toISOString().startsWith(day)
}

router.put(classPath + '/access', async (req, res) => {
  const { expiresAt, regenerate = false } = req.body ?? {}
  const category = req.body?.category
  if (category !== undefined && (typeof category !== 'string' || category.length > 60)) {
    return res.status(400).json({ message: 'Use a category up to 60 characters.' })
  }
  if (typeof regenerate !== 'boolean' || !validExpiry(expiresAt)) {
    return res.status(400).json({ message: 'Choose a future expiry date and time.' })
  }
  const { rows: [offer] } = await pool.query(
    `INSERT INTO recording_offers (class_id, code, access_id, expires_at, category)
     SELECT id, $2, $3, $4, COALESCE($6, '') FROM upcoming_classes WHERE id = $1 AND $4::timestamptz > clock_timestamp()
     ON CONFLICT (class_id) DO UPDATE SET
       category = COALESCE($6, recording_offers.category),
       code = CASE WHEN $5 THEN EXCLUDED.code ELSE recording_offers.code END,
       access_id = CASE WHEN $5 OR recording_offers.expires_at <= clock_timestamp() THEN EXCLUDED.access_id ELSE recording_offers.access_id END,
       expires_at = EXCLUDED.expires_at
     RETURNING code, category, expires_at AS "expiresAt"`,
    [req.params.classId, randomBytes(8).toString('hex').toUpperCase(), randomUUID(), new Date(expiresAt), regenerate,
      category?.trim().replace(/\s+/g, ' ') ?? null],
  )
  if (!offer) return res.status(409).json({ message: 'Refresh the class and choose a future expiry time.' })
  res.json({ serverNow: Date.now(), offer })
})

// Multipart fields arrive as strings. Only an explicit zero grants free access.
function readPrice(value) {
  const amount = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value
  return Number.isSafeInteger(amount) && (amount === 0 || (amount >= 100 && amount <= 100_000_000)) ? amount : null
}

router.put(classPath + '/sessions/:recordingId/price', async (req, res) => {
  const price = readPrice(req.body?.priceInr)
  if (price === null) return res.status(400).json({ message: 'Choose a valid session price.' })
  const { rows: [recording] } = await pool.query(
    `UPDATE class_recordings v SET price_inr = $3, price_usd = NULL
     WHERE class_id = $1 AND id = $2 AND ${activeRecording} RETURNING ${adminVideoFields}`,
    [req.params.classId, req.params.recordingId, price],
  )
  if (!recording) return res.status(404).json({ message: 'Session not found.' })
  res.json({ recording })
})

registerRecordingUploads(router, classPath)

router.post(classPath, upload, async (req, res) => {
  let file = req.files?.video?.[0]
  const cover = req.files?.cover?.[0]
  let saved = false
  try {
    if (req.body?.uploadToken) {
      if (file) return res.status(400).json({ message: 'Choose only one video.' })
      file = await takeRecording(req.params.classId, req.body.uploadToken)
      if (!file) return res.status(409).json({ message: 'Incomplete or expired upload. Please retry.' })
    }
    if (!file) return res.status(400).json({ message: 'Choose an MP4 or WebM video.' })
    const title = String(req.body.title ?? '').trim()
    if (title.length > 160) return res.status(400).json({ message: 'Keep the title under 161 characters.' })
    const price = readPrice(req.body.priceInr)
    if (price === null) return res.status(400).json({ message: 'Choose a valid session price.' })
    if (!(await isVideo(file))) return res.status(400).json({ message: 'Choose a valid MP4 or WebM file with a video track.' })
    if (cover) {
      const image = await encodeCover(cover)
      if (!image) return res.status(400).json({ message: 'Choose a valid JPG, PNG or WebP cover image up to 5 MB.' })
      // The private file is only reachable after the validated WebP is saved and the row is inserted.
      await fs.writeFile(cover.path, image)
    }
    const { rows } = await pool.query(
      `INSERT INTO class_recordings (class_id, title, file_name, price_inr, cover_file_name)
       SELECT id, $2, $3, $4, $5 FROM upcoming_classes WHERE id = $1
       RETURNING ${adminVideoFields}`,
      [req.params.classId, title, file.filename, price, cover?.filename ?? null],
    )
    if (!rows.length) return res.status(404).json({ message: 'Class not found.' })
    saved = true
    res.status(201).json({ recording: rows[0] })
  } finally {
    if (!saved) await Promise.all([file, cover].filter(Boolean).map(item => fs.rm(item.path, { force: true })))
  }
})

router.get('/admin/class-recordings/:recordingId/video', async (req, res) => {
  const { rows } = await pool.query(`SELECT v.file_name FROM class_recordings v WHERE v.id = $1 AND ${activeRecording}`, [req.params.recordingId])
  return stream(req, res, rows[0])
})

router.delete('/admin/class-recordings/:recordingId', async (req, res) => {
  const removed = await deleteRecording(req.params.recordingId)
  if (!removed) return res.status(404).json({ message: 'Recording not found.' })
  res.sendStatus(204)
})

router.use((error, _req, res, next) => {
  if (!(error instanceof multer.MulterError)) return next(error)
  if (error.field === 'cover') return res.status(400).json({ message: 'Upload one JPG, PNG or WebP cover image up to 5 MB.' })
  res.status(400).json({ message: 'Upload one MP4 or WebM video up to 200 MB.' })
})
