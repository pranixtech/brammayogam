import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import rateLimit from 'express-rate-limit'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { Router } from 'express'
import jwt from 'jsonwebtoken'
import multer from 'multer'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser } from '../middleware/authenticateUser.js'
import {
  activePlaylist, canCheckout, confirmRecordingPayment, coversVideo, hasCode, startRecordingPayment,
} from '../recordingPayments.js'
import { feeFromSubunits } from '../registrationCurrency.js'

export const classRecordingsRouter = Router()
const router = classRecordingsRouter
const directory = path.join(config.uploadDirectory, '.class-recordings')
const probe = promisify(execFile)
const formats = new Map([['video/mp4', 'mp4'], ['video/webm', 'webm']])
const upload = multer({
  storage: multer.diskStorage({
    destination(_req, _file, done) {
      fs.mkdir(directory, { recursive: true, mode: 0o700 }).then(() => done(null, directory), done)
    },
    filename(_req, file, done) {
      done(null, randomUUID() + '.' + formats.get(file.mimetype))
    },
  }),
  limits: { files: 1, fileSize: 200 * 1024 * 1024, fields: 4, fieldSize: 1024 },
  fileFilter: (_req, file, done) => done(null, formats.has(file.mimetype)),
}).single('video')

async function isVideo(file) {
  // Restrict the demuxer and protocols so a disguised playlist cannot request other resources.
  try {
    const { stdout } = await probe('ffprobe', [
      '-v', 'error', '-protocol_whitelist', 'file', '-f', file.mimetype === 'video/mp4' ? 'mov' : 'matroska',
      '-select_streams', 'V:0', '-show_entries', 'stream=codec_type', '-of', 'csv=p=0', file.path,
    ], { timeout: 15000 })
    return stdout.trim() === 'video'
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
       AND o.expires_at > clock_timestamp() AND ${activePlaylist}`, [code, classId, recordingId],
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
const classFields = `c.id AS "classId", c.title AS "classTitle", c.translations->'ta'->>'title' AS "classTitleTa",
  c.recordings_delete_at AS "deleteAt"`
const videoFields = `v.id AS "recordingId", v.title AS "recordingTitle"`
const videoJoins = `FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
  LEFT JOIN recording_offers o ON o.class_id = c.id`
const paid = `EXISTS (SELECT 1 FROM recording_orders p WHERE ${coversVideo}
  AND p.user_id = $1 AND p.paid_at IS NOT NULL)`
const free = `(${hasCode} AND v.price_inr = 0)`

// Never disclose prices or distinguish paid and free offers in the catalog.
router.get('/class-recordings/catalog', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${classFields}, COALESCE(o.category, '') AS category,
            CASE WHEN c.deleted_at IS NULL THEN '/uploads/' || c.file_name END AS poster,
            ${videoFields}, o.expires_at AS "expiresAt", COALESCE(o.expires_at > clock_timestamp(), false) AS available,
            ${paid} AS purchased, v.price_inr IS NOT NULL AS configured
     ${videoJoins} WHERE ${activePlaylist}
     ORDER BY v.created_at DESC, v.id DESC`, [req.user.id],
  )
  const classes = new Map()
  for (const { recordingId, recordingTitle, purchased, configured, ...course } of rows) {
    if (!classes.has(course.classId)) classes.set(course.classId, { ...course, sessions: [] })
    classes.get(course.classId).sessions.push({ recordingId, recordingTitle, purchased, configured })
  }
  res.json({ serverNow: Date.now(), classes: [...classes.values()], viewer: String(req.user.id) })
})

router.get('/class-recordings/purchases', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${orderFields}, ${classFields},
            EXISTS (SELECT 1 FROM class_recordings v WHERE ${coversVideo} AND ${activePlaylist}) AS available
     FROM recording_orders p JOIN upcoming_classes c ON c.id = p.class_id
     WHERE p.user_id = $1 ORDER BY p.created_at DESC`, [req.user.id],
  )
  res.json({ orders: rows.map(withFee) })
})

// Only a historical class pass can return multiple videos. A code alone opens checkout for paid sessions.
router.get('/class-recordings', async (req, res) => {
  const { purchase, classId, recordingId } = req.query
  if (!purchase && (!classId || !recordingId)) return res.status(403).json({ message: 'Choose a session.' })
  const { rows } = await pool.query(
    `SELECT ${classFields}, ${videoFields}, v.created_at AS "createdAt", o.expires_at AS "expiresAt",
            ${paid} AS purchased, COALESCE(${free}, false) AS unlocked, v.price_inr AS "priceInr",
            (SELECT country FROM user_accounts WHERE id = $1) AS country,
            (SELECT p.order_id FROM recording_orders p WHERE p.user_id = $1 AND p.recording_id = v.id
             ORDER BY p.created_at DESC LIMIT 1) AS "orderId"
     ${videoJoins}
     WHERE ${activePlaylist} AND (
       ($3::text IS NULL AND c.id::text = $4 AND v.id::text = $5 AND (${canCheckout} OR ${free} OR ${paid}))
       OR EXISTS (SELECT 1 FROM recording_orders p WHERE p.order_id = $3 AND p.user_id = $1
                  AND p.paid_at IS NOT NULL AND ${coversVideo})
     ) ORDER BY v.created_at DESC, v.id DESC`,
    [req.user.id, accessId(req, recordingId), purchase ?? null, classId ?? null, recordingId ?? null],
  )
  if (!rows.length) return res.status(403).json({ message: 'Select an available session or paid order.' })
  const recordings = rows.filter(v => v.purchased || v.unlocked).map(v => ({ id: v.recordingId, title: v.recordingTitle, createdAt: v.createdAt }))
  res.json({ serverNow: Date.now(), course: { ...rows[0], playable: recordings.length > 0 }, recordings, viewer: String(req.user.id) })
})

router.post('/class-recordings/order', async (req, res) => {
  res.json(await startRecordingPayment(req.user.id, accessId(req, req.body?.recordingId), req.body))
})

router.post('/class-recordings/confirm', async (req, res) => {
  res.json(await confirmRecordingPayment(req.user.id, req.body))
})

function stream(res, row) {
  if (!row) return res.sendStatus(404)
  // Only serve a server-generated filename after checking access, including range requests.
  res.sendFile(row.file_name, { root: directory, cacheControl: false, lastModified: false })
}

router.get('/class-recordings/:recordingId/video', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.file_name ${videoJoins} WHERE v.id = $3 AND ${activePlaylist} AND (${paid} OR ${free})`,
    [req.user.id, accessId(req, req.params.recordingId), req.params.recordingId],
  )
  stream(res, rows[0])
})

router.use('/admin/class-recordings', authenticateAdmin)
router.get('/admin/class-recordings', async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id, title, deleted_at IS NOT NULL AS archived
     FROM upcoming_classes ORDER BY archived, created_at DESC, id DESC`,
  )
  res.json({ classes: rows })
})

const classPath = '/admin/class-recordings/classes/:classId'
router.get(classPath, async (req, res) => {
  const params = [req.params.classId]
  const { rows: [course] } = await pool.query('SELECT recordings_delete_at AS "deleteAt" FROM upcoming_classes WHERE id = $1', params)
  if (!course) return res.status(404).json({ message: 'Class not found.' })
  const { rows: [offer] } = await pool.query(
    `SELECT code, category, expires_at AS "expiresAt"
     FROM recording_offers WHERE class_id = $1`, params,
  )
  const { rows: orders } = await pool.query(
    `SELECT ${orderFields}, u.full_name AS name, u.email, u.phone, u.id AS "userId"
     FROM recording_orders p JOIN user_accounts u ON u.id = p.user_id
     WHERE p.class_id = $1 ORDER BY p.created_at DESC`, params,
  )
  const recordings = await pool.query(
    `SELECT id, title, price_inr AS "priceInr", created_at AS "createdAt" FROM class_recordings
     WHERE class_id = $1 ORDER BY created_at DESC, id DESC`, params,
  )
  res.json({ serverNow: Date.now(), deleteAt: course.deleteAt, offer: offer || null, orders: orders.map(withFee), recordings: recordings.rows })
})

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

function validSchedule(value) {
  return value === null || (typeof value === 'string' && /Z$/.test(value) && Date.parse(value) > Date.now())
}

router.put(classPath + '/schedule', async (req, res) => {
  const date = req.body?.deleteAt
  if (!validSchedule(date)) return res.status(400).json({ message: 'Choose a future deletion date or cancel the schedule.' })
  const { rows: [course] } = await pool.query(
    `UPDATE upcoming_classes c SET recordings_delete_at = $2
     WHERE c.id = $1 AND ${activePlaylist} AND ($2::timestamptz IS NULL OR $2 > NOW())
     RETURNING recordings_delete_at AS "deleteAt"`, [req.params.classId, date && new Date(date)],
  )
  if (!course) return res.status(409).json({ message: 'The playlist has expired or is unavailable. Refresh the class.' })
  res.json(course)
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
    `UPDATE class_recordings SET price_inr = $3, price_usd = NULL WHERE class_id = $1 AND id = $2
     RETURNING id, title, price_inr AS "priceInr", created_at AS "createdAt"`,
    [req.params.classId, req.params.recordingId, price],
  )
  if (!recording) return res.status(404).json({ message: 'Session not found.' })
  res.json({ recording })
})

router.post(classPath, upload, async (req, res) => {
  const file = req.file
  if (!file) return res.status(400).json({ message: 'Choose an MP4 or WebM video.' })
  let saved = false
  try {
    const title = String(req.body.title ?? '').trim()
    if (title.length > 160) return res.status(400).json({ message: 'Keep the title under 161 characters.' })
    const price = readPrice(req.body.priceInr)
    if (price === null) return res.status(400).json({ message: 'Choose a valid session price.' })
    const date = req.body.deleteAt ?? null
    if (!validSchedule(date)) return res.status(400).json({ message: 'Choose a future deletion date.' })
    if (!(await isVideo(file))) return res.status(400).json({ message: 'Choose a valid MP4 or WebM file with a video track.' })
    const { rows } = await pool.query(
      `WITH playlist AS (
         UPDATE upcoming_classes c SET recordings_delete_at = COALESCE($5::timestamptz, recordings_delete_at)
         WHERE c.id = $1 AND ${activePlaylist} AND ($5::timestamptz IS NULL OR $5 > NOW())
         RETURNING id, recordings_delete_at
       )
       INSERT INTO class_recordings (class_id, title, file_name, price_inr)
       SELECT id, $2, $3, $4 FROM playlist
       RETURNING id, title, price_inr AS "priceInr", created_at AS "createdAt",
                 (SELECT recordings_delete_at FROM playlist) AS "deleteAt"`,
      [req.params.classId, title, file.filename, price, date && new Date(date)],
    )
    if (!rows.length) return res.status(409).json({ message: 'Playlist unavailable or deletion date passed. Refresh the class.' })
    saved = true
    const { deleteAt, ...recording } = rows[0]
    res.status(201).json({ recording, deleteAt })
  } finally {
    if (!saved) await fs.rm(file.path, { force: true })
  }
})

router.get('/admin/class-recordings/:recordingId/video', async (req, res) => {
  const { rows } = await pool.query(`SELECT v.file_name ${videoJoins} WHERE v.id = $1 AND ${activePlaylist}`, [req.params.recordingId])
  stream(res, rows[0])
})

router.delete('/admin/class-recordings/:recordingId', async (req, res) => {
  const { rows } = await pool.query('DELETE FROM class_recordings WHERE id = $1 RETURNING file_name', [req.params.recordingId])
  if (!rows.length) return res.status(404).json({ message: 'Recording not found.' })
  await fs.rm(path.join(directory, rows[0].file_name), { force: true })
  res.sendStatus(204)
})

router.use((error, _req, res, next) => {
  if (!(error instanceof multer.MulterError)) return next(error)
  res.status(400).json({ message: 'Upload one MP4 or WebM video up to 200 MB.' })
})
