import { hasCompletedClassPayment } from './submissions.js'
import { checkDeekshaAvailability } from '../deekshaPayments.js'
import { activeRecording, coversVideo, sessionGrant } from '../recordingPayments.js'
import { cleanMeetingUrl } from '../meetingUrl.js'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'

export const staffRouter = Router()
const router = staffRouter
const derive = promisify(scrypt)
const cookie = 'brahmam_staff'
const claims = { issuer: 'brahmam-foundation', audience: 'brahmam-staff', algorithm: 'HS256' }
const options = { httpOnly: true, secure: config.cookieSecure, sameSite: 'strict', path: '/api/staff' }
const text = value => typeof value === 'string' ? value.trim() : ''
function fail(message, statusCode = 400) {
  throw Object.assign(new Error(message), { statusCode })
}

router.use(['/staff', '/admin/staff'], (req, res, next) => {
  res.set('Cache-Control', 'private, no-store')
  if (req.method !== 'GET' && !req.is('application/json')) fail('JSON required.')
  next()
})
router.use('/admin/staff', authenticateAdmin)
router.get('/admin/staff', async (_req, res) => {
  const { rows } = await pool.query('SELECT id, username, enabled FROM staff_accounts ORDER BY username')
  res.json({ accounts: rows })
})

async function passwordFields(password) {
  if (typeof password !== 'string' || password.trim().length < 12 || password.length > 256) fail('Use a password of 12 to 256 characters.')
  const salt = randomBytes(16).toString('hex')
  return [(await derive(password, salt, 64)).toString('hex'), salt]
}

router.post('/admin/staff', async (req, res) => {
  const username = text(req.body.username).toLowerCase()
  if (!/^[a-z0-9][a-z0-9._-]{2,49}$/.test(username)) fail('Use 3–50 letters, digits, dots, underscores or hyphens.')
  const fields = await passwordFields(req.body.password)
  const { rows } = await pool.query(
    `INSERT INTO staff_accounts (username,password_hash,salt,created_by) VALUES ($1,$2,$3,$4)
     ON CONFLICT DO NOTHING RETURNING id, username, enabled`, [username, ...fields, req.admin.username])
  if (!rows.length) fail('Staff username already exists.', 409)
  res.status(201).json(rows[0])
})

router.patch('/admin/staff/:id', async (req, res) => {
  const { enabled, password } = req.body
  const update = typeof enabled === 'boolean'
    ? ['enabled=$2', enabled]
    : ['password_hash=$2, salt=$3', ...await passwordFields(password)]
  const [assignment, ...values] = update
  const { rows } = await pool.query(
    `UPDATE staff_accounts SET ${assignment}, version=version+1 WHERE id::text=$1 RETURNING id,username,enabled`,
    [req.params.id, ...values])
  if (!rows.length) fail('Staff account not found.', 404)
  res.json(rows[0])
})

router.post('/staff/login', rateLimit({ limit: 12, windowMs: 900000, skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Try again in 15 minutes.' } }), async (req, res) => {
  const { password } = req.body
  if (typeof password !== 'string' || password.length > 256) fail('Invalid credentials.', 401)
  const { rows: [staff] } = await pool.query('SELECT * FROM staff_accounts WHERE username=$1', [text(req.body.username).toLowerCase()])
  const hash = await derive(password, staff?.salt || 'missing-account', 64)
  if (!staff?.enabled || !timingSafeEqual(hash, Buffer.from(staff.password_hash, 'hex'))) fail('Invalid credentials.', 401)
  const token = jwt.sign({ id: staff.id, version: staff.version }, config.jwtSecret, { ...claims, expiresIn: '8h' })
  res.cookie(cookie, token, { ...options, maxAge: 8 * 3600000 }).json({ username: staff.username })
})
router.post('/staff/logout', (_req, res) => res.clearCookie(cookie, options).sendStatus(204))

router.use('/staff', async (req, res, next) => {
  let session
  try {
    session = jwt.verify(req.cookies[cookie], config.jwtSecret, { issuer: claims.issuer, audience: claims.audience, algorithms: ['HS256'] })
  } catch {
    return res.status(401).json({ message: 'Sign in as staff.' })
  }
  const { rows } = await pool.query('SELECT id, username, version FROM staff_accounts WHERE id=$1 AND enabled AND version=$2',
    [session.id, session.version])
  if (!rows.length) fail('Staff session expired.', 401)
  req.staff = rows[0]
  next()
})
router.get('/staff/session', (req, res) => res.json({ username: req.staff.username }))

const products = {
  class: `SELECT id, title, fee_amount AS amount, non_refundable, meeting_url
          FROM upcoming_classes WHERE deleted_at IS NULL AND fee_amount > 0`,
  deeksha: `SELECT id, title, fee_amount AS amount, non_refundable, meeting_url
            FROM deeksha_programs WHERE is_published AND fee_amount > 0`,
  recording: `SELECT v.id, c.title || ' · ' || COALESCE(NULLIF(v.title,''), 'Video #' || v.id) AS title,
              v.price_inr / 100.0 AS amount, v.delete_at FROM class_recordings v
              JOIN upcoming_classes c ON c.id=v.class_id WHERE ${activeRecording} AND v.price_inr > 0`,
}
router.get('/staff/programs', async (_req, res) => {
  const items = {}
  for (const [kind, sql] of Object.entries(products)) {
    const { rows } = await pool.query(sql + ' ORDER BY 1 DESC')
    items[kind] = rows.map(item => ({ id: String(item.id), title: item.title, amount: Number(item.amount), deleteAt: item.delete_at }))
  }
  res.json(items)
})

async function customer(db, lookup) {
  const key = text(lookup)
  if (!key || key.length > 320) fail('Enter the registered email or customer ID.')
  const { rows: [user] } = await db.query(
    `SELECT id, full_name AS name, email, COALESCE(whatsapp_number, phone) AS phone, city, country,
      firebase_uid IS NOT NULL AS linked FROM user_accounts
      WHERE NOT is_blocked AND (lower(email)=lower($1) OR registration_code=upper($1))`, [key])
  if (!user) fail('No active account found. Check the email or customer ID.', 404)
  return user
}

router.post('/staff/customer', async (req, res) => {
  const { id, name, linked, phone } = await customer(pool, req.body.lookup)
  res.json({ id: String(id), name, linked, hasPhone: Boolean(phone) })
})

async function receipts(staffId) {
  const { rows } = await pool.query(
    `SELECT r.id, r.kind, r.title, r.customer_name AS name, r.phone, r.amount, r.method, r.reference,
            r.created_at AS "createdAt", s.username
     FROM staff_receipts r JOIN staff_accounts s ON s.id=r.staff_id
     WHERE ($1::bigint IS NULL OR r.staff_id=$1) ORDER BY r.id DESC LIMIT 100`, [staffId])
  return rows
}
router.get('/staff/receipts', async (req, res) => res.json(await receipts(req.staff.id)))
router.get('/admin/staff/receipts', async (_req, res) => res.json(await receipts(null)))

function contact(body, user) {
  const name = text(user?.name || body.name)
  const email = text(user ? user.email : body.email).toLowerCase()
  const city = text(user?.city || body.city)
  const country = text(user?.country || body.country).toUpperCase()
  let phone = text(user?.phone || body.phone).replace(/[ ()-]/g, '')
  if (country === 'IN' && /^[6-9]\d{9}$/.test(phone)) phone = '91' + phone
  if (country === 'IN' && !/^\+?91[6-9]\d{9}$/.test(phone)) fail('Enter a valid Indian mobile number.')
  phone = '+' + phone.replace(/^\+/, '')
  if (!name || name.length > 120 || city.length > 100 || !/^[A-Z]{2}$/.test(country)
    || !/^\+[1-9]\d{7,14}$/.test(phone) || email.length > 320 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    fail('Check customer name, email, country and phone including country code.')
  }
  return { name, email, city, country, phone }
}

async function register(db, staff, body) {
  const { kind, itemId, method, userId } = body
  const reference = method === 'CASH' ? null : text(body.reference).toUpperCase()
  if (typeof kind !== 'string' || !Object.hasOwn(products, kind) || !/^[1-9]\d{0,17}$/.test(text(itemId))) fail('Choose a valid program.')
  if (!['CASH', 'UPI', 'BANK_TRANSFER'].includes(method) || (method !== 'CASH' && !/^[A-Z0-9._/-]{4,80}$/.test(reference))) fail('Check the payment method and reference.')
  if (body.confirmed !== true) fail('Confirm customer consent and payment first.')
  const auth = await db.query('SELECT id FROM staff_accounts WHERE id=$1 AND enabled AND version=$2 FOR SHARE', [staff.id, staff.version])
  if (!auth.rows.length) fail('Sign in again.', 401)
  const user = userId ? await customer(db, body.lookup) : null
  if (user && String(user.id) !== userId) fail('Account changed. Check customer again.', 409)
  if (kind === 'recording' && !user?.linked) fail('A Google-linked customer account is required to watch recordings.')
  const { name, phone, email, city, country } = contact(body, user)
  const uid = user?.id ?? null
  const { rows: [item] } = await db.query(products[kind] + (kind === 'recording' ? ' AND v.id=$1 FOR UPDATE OF v' : ' AND id=$1 FOR UPDATE'), [itemId])
  if (!item || Number(item.amount) !== body.amount || item.title !== body.title) fail('Selection or price changed. Refresh and check again.', 409)
  if (kind === 'class' && await hasCompletedClassPayment({ userId: uid, email, phone, classId: itemId, fullName: name, attendeeRelation: 'SELF' }, db)) {
    fail('Customer already registered for this class.', 409)
  }
  if (kind === 'deeksha') {
    await checkDeekshaAvailability(db, null, phone, [itemId])
    if (uid) await checkDeekshaAvailability(db, uid, phone, [itemId])
  }
  if (kind === 'recording') {
    const prior = await db.query(`SELECT 1 FROM class_recordings v WHERE v.id=$2 AND
      (${sessionGrant} OR EXISTS (SELECT 1 FROM recording_orders p WHERE ${coversVideo}
      AND p.user_id=$1 AND p.paid_at IS NOT NULL))`, [uid, itemId])
    if (prior.rows.length) fail('Viewer already has access.', 409)
  }
  const { rows: [receipt] } = await db.query(
    `INSERT INTO staff_receipts (staff_id, kind, item_id, title, customer_name, phone, email, user_id, amount, method, reference)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
    [staff.id, kind, itemId, item.title, name, phone, email, uid, item.amount, method, reference])
  const actor = 'Staff: ' + staff.username
  const fields = [name, email, phone, city, country, uid, item.amount, item.non_refundable, method, actor, receipt.id]
  if (kind === 'class') {
    await db.query(
      `INSERT INTO class_registrations (full_name,email,phone,city,country,user_id,fee_amount,non_refundable,
       payment_method,payment_verified_by,staff_receipt_id,class_id,class_title,payer_name,payment_status,
       payment_verified_at,payment_status_updated_by,payment_status_updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$1,'VERIFIED',NOW(),$10,NOW())`, [...fields, itemId, item.title])
  } else if (kind === 'deeksha') {
    const snapshot = [{ id: itemId, title: item.title, feeAmount: body.amount, nonRefundable: item.non_refundable }]
    const { rows: [submission] } = await db.query(
      `INSERT INTO deeksha_submissions (full_name,email,phone,city,country,user_id,fee_amount,non_refundable,
       payment_method,payment_verified_by,staff_receipt_id,selected_programs,amount_paise,payment_status,payment_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'VERIFIED',NOW()) RETURNING id`,
      [...fields, JSON.stringify(snapshot), Math.round(body.amount * 100)])
    if (uid) await db.query('INSERT INTO deeksha_enrollments (user_id,program_id,submission_id) VALUES ($1,$2,$3)', [uid, itemId, submission.id])
  } else {
    await db.query('INSERT INTO recording_access_grants (user_id,recording_id,granted_by,staff_receipt_id) VALUES ($1,$2,$3,$4)',
      [uid, itemId, actor, receipt.id])
  }
  return { id: receipt.id, name, title: item.title, meetingUrl: cleanMeetingUrl(item.meeting_url) }
}

router.post('/staff/registrations', async (req, res) => {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const result = await register(db, req.staff, req.body)
    await db.query('COMMIT')
    res.status(201).json(result)
  } catch (error) {
    await db.query('ROLLBACK')
    if (error.code === '23505') fail('This payment reference or enrollment is already recorded.', 409)
    throw error
  } finally {
    db.release()
  }
})
