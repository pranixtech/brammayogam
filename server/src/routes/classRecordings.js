import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { Router } from 'express'
import multer from 'multer'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { authenticateUser } from '../middleware/authenticateUser.js'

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
for (const key of ['classId', 'recordingId', 'registrationId']) router.param(key, validateId)

router.use(['/class-recordings', '/admin/class-recordings'], (_req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  next()
})

const eligible = "payment_status IN ('VERIFIED', 'APPROVED')"
const access = `EXISTS (
  SELECT 1 FROM class_registrations r
  WHERE r.class_id = v.class_id AND r.user_id = $1
    AND r.attended_at IS NOT NULL AND r.${eligible}
)`

router.get('/class-recordings', authenticateUser, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.id, v.title, v.created_at AS "createdAt", c.title AS "classTitle",
            c.translations->'ta'->>'title' AS "classTitleTa"
     FROM class_recordings v JOIN upcoming_classes c ON c.id = v.class_id
     WHERE ${access} ORDER BY v.created_at DESC, v.id DESC`, [req.user.id],
  )
  res.json({ recordings: rows })
})

function stream(res, row) {
  if (!row) return res.sendStatus(404)
  // Only serve a server-generated filename after checking access, including range requests.
  res.sendFile(row.file_name, { root: directory, cacheControl: false, lastModified: false })
}

router.get('/class-recordings/:recordingId/video', authenticateUser, async (req, res) => {
  const { rows } = await pool.query(
    `SELECT v.file_name FROM class_recordings v WHERE v.id = $2 AND ${access}`,
    [req.user.id, req.params.recordingId],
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
  const registrations = await pool.query(
    `SELECT id, full_name AS name, phone, payer_name AS "payerName", attendee_relation AS relation,
            user_id AS "accountId", attended_at IS NOT NULL AS attended
     FROM class_registrations WHERE class_id = $1 AND ${eligible} ORDER BY full_name, id`, params,
  )
  const recordings = await pool.query(
    `SELECT id, title, created_at AS "createdAt" FROM class_recordings
     WHERE class_id = $1 ORDER BY created_at DESC, id DESC`, params,
  )
  res.json({ registrations: registrations.rows, recordings: recordings.rows })
})

router.patch(classPath + '/attendance/:registrationId', async (req, res) => {
  const attended = req.body?.attended
  if (typeof attended !== 'boolean') return res.status(400).json({ message: 'Choose an attendance status.' })
  const { rowCount } = await pool.query(
    `UPDATE class_registrations SET attended_at = CASE WHEN $3 THEN COALESCE(attended_at, NOW()) ELSE NULL END
     WHERE id = $1 AND class_id = $2 AND user_id IS NOT NULL AND ${eligible}`,
    [req.params.registrationId, req.params.classId, attended],
  )
  if (!rowCount) return res.status(404).json({ message: 'This registration is no longer eligible. Refresh the list.' })
  res.sendStatus(204)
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
