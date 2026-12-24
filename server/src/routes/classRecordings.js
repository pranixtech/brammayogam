import { execFile } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import rateLimit from 'express-rate-limit'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { Router } from 'express'
import multer from 'multer'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser, optionallyAuthenticateUser } from '../middleware/authenticateUser.js'
import { confirmRecordingPayment, startRecordingPayment } from '../recordingPayments.js'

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
  limits: { files: 1, fileSize: 200 * 1024 * 1024, fields: 1, fieldSize: 1024 },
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

const codeLimit = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait 15 minutes before trying again.' },
})
const cookieName = 'recording_access'
function accessId(req) {
  const id = req.cookies[cookieName]
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) ? id : null
}

router.post('/class-recordings/access', codeLimit, async (req, res) => {
  const code = String(req.body?.code ?? '').toUpperCase().replace(/[\s-]/g, '')
  const classId = req.body?.classId
  if (typeof classId !== 'string' || !/^[1-9]\d{0,18}$/.test(classId) || !/^[0-9A-F]{16}$/.test(code)) {
    return res.status(400).json({ message: 'Choose a class and enter its access code.' })
  }
  const { rows: [offer] } = await pool.query(
    `SELECT access_id, expires_at FROM recording_offers
     WHERE code = $1 AND class_id::text = $2 AND expires_at > NOW()`, [code, classId],
  )
  if (!offer) return res.status(400).json({ message: 'This code is invalid or expired for the selected class.' })
  // The shareable code never travels in a return URL or client-side storage.
  res.cookie(cookieName, offer.access_id, {
    path: '/api/class-recordings', httpOnly: true, sameSite: 'lax', secure: config.cookieSecure,
    expires: offer.expires_at,
  })
  res.sendStatus(204)
})

const orderFields = `p.order_id AS "orderId", p.payment_id AS "paymentId", p.amount, p.currency,
  p.created_at AS "createdAt", p.paid_at AS "paidAt"`
const classFields = `c.id AS "classId", c.title AS "classTitle", c.translations->'ta'->>'title' AS "classTitleTa"`

// Public metadata only. Never include access credentials, playback URLs or payment identifiers.
router.get('/class-recordings/catalog', optionallyAuthenticateUser, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${classFields}, COALESCE(o.category, '') AS category,
            CASE WHEN c.deleted_at IS NULL THEN '/uploads/' || c.file_name END AS poster,
            videos.titles, o.price_inr AS "priceInr", o.price_usd AS "priceUsd",
            COALESCE(o.expires_at > NOW(), false) AS available,
            EXISTS (SELECT 1 FROM recording_orders p WHERE p.class_id = c.id
                    AND p.user_id = $1 AND p.paid_at IS NOT NULL) AS purchased,
            COALESCE($1::bigint IS NOT NULL AND o.price_inr = 0 AND o.access_id = $2
                     AND o.expires_at > NOW(), false) AS unlocked
     FROM upcoming_classes c
     JOIN (SELECT class_id, array_agg(title ORDER BY created_at DESC, id DESC) AS titles,
                  MAX(created_at) AS newest FROM class_recordings GROUP BY class_id) videos
       ON videos.class_id = c.id
     LEFT JOIN recording_offers o ON o.class_id = c.id
     ORDER BY videos.newest DESC, c.id DESC`, [req.user?.id ?? null, accessId(req)],
  )
  res.json({ classes: rows })
})

router.get('/class-recordings/purchases', authenticateUser, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${orderFields}, ${classFields} FROM recording_orders p JOIN upcoming_classes c ON c.id = p.class_id
     WHERE p.user_id = $1 ORDER BY p.created_at DESC`, [req.user.id],
  )
  res.json({ orders: rows })
})

// A captured purchase outlives price changes, class archiving and code expiry.
const access = `EXISTS (SELECT 1 FROM recording_orders p WHERE p.class_id = v.class_id
  AND p.user_id = $1 AND p.paid_at IS NOT NULL)
  OR EXISTS (SELECT 1 FROM recording_offers o WHERE o.class_id = v.class_id
  AND o.access_id = $2 AND o.price_inr = 0 AND o.expires_at > NOW())`

router.get('/class-recordings', authenticateUser, async (req, res) => {
  const purchase = req.query.purchase
  const classId = req.query.classId
  const params = [req.user.id, accessId(req)]
  const { rows: [course] } = await pool.query(
    `SELECT ${classFields}, o.price_inr AS "priceInr", o.price_usd AS "priceUsd", o.expires_at AS "expiresAt",
      (SELECT COUNT(*)::int FROM class_recordings v WHERE v.class_id = c.id) AS "videoCount",
      (SELECT p.order_id FROM recording_orders p WHERE p.user_id = $1 AND p.class_id = c.id
       ORDER BY p.paid_at DESC NULLS LAST, p.created_at DESC LIMIT 1) AS "orderId"
     FROM upcoming_classes c LEFT JOIN recording_offers o ON o.class_id = c.id
     WHERE ($4::text IS NULL OR c.id::text = $4)
       AND (($3::text IS NULL AND o.access_id = $2 AND o.expires_at > NOW())
         OR EXISTS (SELECT 1 FROM recording_orders p
                    WHERE p.user_id = $1 AND p.class_id = c.id AND p.paid_at IS NOT NULL
                      AND (p.order_id = $3 OR ($3 IS NULL AND $4 IS NOT NULL))))`,
    [...params, purchase == null ? null : String(purchase), classId == null ? null : String(classId)],
  )
  if (!course) return res.status(403).json({ message: 'Enter a valid class code or select a paid order.' })
  const { rows } = await pool.query(
    `SELECT v.id, v.title, v.created_at AS "createdAt" FROM class_recordings v
     WHERE v.class_id = $3 AND (${access}) ORDER BY v.created_at DESC, v.id DESC`,
    [...params, course.classId],
  )
  res.json({ course, recordings: rows, viewer: String(req.user.id) })
})

router.post('/class-recordings/order', authenticateUser, async (req, res) => {
  res.json(await startRecordingPayment(req.user.id, accessId(req), req.body))
})

router.post('/class-recordings/confirm', authenticateUser, async (req, res) => {
  res.json(await confirmRecordingPayment(req.user.id, req.body))
})

function stream(res, row) {
  if (!row) return res.sendStatus(404)
  // Only serve a server-generated filename after checking access, including range requests.
  res.sendFile(row.file_name, { root: directory, cacheControl: false, lastModified: false })
}

router.get('/class-recordings/:recordingId/video', authenticateUser, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.file_name FROM class_recordings v WHERE v.id = $3 AND (${access})`,
    [req.user.id, accessId(req), req.params.recordingId],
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
  const { rows: [offer] } = await pool.query(
    `SELECT code, category, expires_at AS "expiresAt", price_inr AS "priceInr", price_usd AS "priceUsd"
     FROM recording_offers WHERE class_id = $1`, params,
  )
  const { rows: orders } = await pool.query(
    `SELECT ${orderFields}, u.full_name AS name, u.email, u.phone, u.id AS "userId"
     FROM recording_orders p JOIN user_accounts u ON u.id = p.user_id
     WHERE p.class_id = $1 ORDER BY p.created_at DESC`, params,
  )
  const recordings = await pool.query(
    `SELECT id, title, created_at AS "createdAt" FROM class_recordings
     WHERE class_id = $1 ORDER BY created_at DESC, id DESC`, params,
  )
  res.json({ offer: offer || null, orders, recordings: recordings.rows })
})

function validPrice(value) {
  return Number.isSafeInteger(value) && value >= 100 && value <= 100000000
}

router.put(classPath + '/access', async (req, res) => {
  const { priceInr, priceUsd = null, expiresAt, regenerate = false } = req.body ?? {}
  const category = req.body?.category
  if (category !== undefined && (typeof category !== 'string' || category.length > 60)) {
    return res.status(400).json({ message: 'Use a category up to 60 characters.' })
  }
  if ((priceInr !== 0 && !validPrice(priceInr)) || (priceUsd !== null && (!priceInr || !validPrice(priceUsd)))) {
    return res.status(400).json({ message: 'Use 0 for free access, or a price from 1 to 1,000,000 per currency.' })
  }
  if (typeof regenerate !== 'boolean' || typeof expiresAt !== 'string' || !(Date.parse(expiresAt) > Date.now())) {
    return res.status(400).json({ message: 'Choose a future expiry date and time.' })
  }
  const { rows: [offer] } = await pool.query(
    `INSERT INTO recording_offers (class_id, code, access_id, expires_at, price_inr, price_usd, category)
     SELECT id, $2, $3, $4, $5, $6, COALESCE($8, '') FROM upcoming_classes WHERE id = $1
     ON CONFLICT (class_id) DO UPDATE SET
       category = COALESCE($8, recording_offers.category),
       code = CASE WHEN $7 THEN EXCLUDED.code ELSE recording_offers.code END,
       access_id = CASE WHEN $7 THEN EXCLUDED.access_id ELSE recording_offers.access_id END,
       expires_at = EXCLUDED.expires_at, price_inr = EXCLUDED.price_inr, price_usd = EXCLUDED.price_usd
     RETURNING code, category, expires_at AS "expiresAt", price_inr AS "priceInr", price_usd AS "priceUsd"`,
    [req.params.classId, randomBytes(8).toString('hex').toUpperCase(), randomUUID(), new Date(expiresAt), priceInr, priceUsd, regenerate,
      category?.trim().replace(/\s+/g, ' ') ?? null],
  )
  if (!offer) return res.status(404).json({ message: 'Class not found.' })
  res.json({ offer })
})

router.post(classPath, upload, async (req, res) => {
  const file = req.file
  if (!file) return res.status(400).json({ message: 'Choose an MP4 or WebM video.' })
  let saved = false
  try {
    const title = String(req.body.title ?? '').trim()
    if (title.length > 160) return res.status(400).json({ message: 'Keep the title under 161 characters.' })
    if (!(await isVideo(file))) return res.status(400).json({ message: 'Choose a valid MP4 or WebM file with a video track.' })
    const { rows } = await pool.query(
      `INSERT INTO class_recordings (class_id, title, file_name)
       SELECT id, $2, $3 FROM upcoming_classes WHERE id = $1
       RETURNING id, title, created_at AS "createdAt"`, [req.params.classId, title, file.filename],
    )
    if (!rows.length) return res.status(404).json({ message: 'Class not found.' })
    saved = true
    res.status(201).json({ recording: rows[0] })
  } finally {
    if (!saved) await fs.rm(file.path, { force: true })
  }
})

router.get('/admin/class-recordings/:recordingId/video', async (req, res) => {
  const { rows } = await pool.query('SELECT file_name FROM class_recordings WHERE id = $1', [req.params.recordingId])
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
