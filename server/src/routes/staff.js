import { listUsers } from '../userDirectory.js'
import { listStudents, studentScope } from './staffStudents.js'
import { registerInviteRoutes } from './classLinks.js'
import { guestContact } from '../guestRegistration.js'
import { sendOtpByBlackSms } from '../blackSms.js'
import { hasCompletedClassPayment } from './submissions.js'
import { checkDeekshaAvailability } from '../deekshaPayments.js'
import { activeRecording, coversVideo, sessionGrant } from '../recordingPayments.js'
import { cleanMeetingUrl } from '../meetingUrl.js'
import { randomBytes, randomInt, randomUUID, createHmac, scrypt, timingSafeEqual } from 'node:crypto'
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
  if (typeof password !== 'string' || Array.from(password.trim()).length < 8 || password.length > 256) fail('Use a password of 8 to 256 characters.')
  const salt = randomBytes(16).toString('hex')
  return [(await derive(password, salt, 64)).toString('hex'), salt]
}

const creationLimit = rateLimit({ limit: 30, windowMs: 900000,
  message: { message: 'Too many attempts. Try again in 15 minutes.' } })
router.post('/admin/staff/otp', creationLimit, async (req, res) => {
  const username = mobile(req.body.username)
  if (!username) fail('Enter a valid 10-digit Indian mobile number.')
  const fields = await passwordFields(req.body.password)
  const existing = await pool.query('SELECT id FROM staff_accounts WHERE username=$1', [username])
  if (existing.rows.length) fail('This mobile number is already registered.', 409)
  const id = randomUUID()
  const code = String(randomInt(100000, 1000000))
  await pool.query("DELETE FROM staff_signup_codes WHERE sent_at < NOW() - INTERVAL '5 minutes'")
  const { rows } = await pool.query(
    `INSERT INTO staff_signup_codes (phone, id, digest, created_by, password_hash, salt)
     VALUES ($1,$2,$3,$4,$5,$6)
     ON CONFLICT (phone) DO UPDATE SET id=EXCLUDED.id, digest=EXCLUDED.digest,
       created_by=EXCLUDED.created_by, password_hash=EXCLUDED.password_hash,
       salt=EXCLUDED.salt, sent_at=NOW(), attempts=0
     WHERE staff_signup_codes.sent_at < NOW() - INTERVAL '60 seconds'
     RETURNING id`, [username, id, otpDigest(id, code), req.admin.username, ...fields])
  if (!rows.length) fail('Wait 60 seconds before requesting another code.', 429)
  try {
    const result = await sendOtpByBlackSms(username.slice(1), code)
    if (!result.delivered) fail('SMS unavailable.', 503)
  } catch {
    await pool.query('DELETE FROM staff_signup_codes WHERE id=$1', [id])
    fail('BlackSMS could not send the code. Check the SMS configuration and try again.', 503)
  }
  res.json({ challengeId: id, username })
})

router.post('/admin/staff', creationLimit, async (req, res) => {
  const challengeId = text(req.body.challengeId)
  const code = text(req.body.code)
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(challengeId) || !/^\d{6}$/.test(code)) {
    fail('Request and enter a six-digit SMS code.')
  }
  // Consume the challenge and create the account in one statement. No session is issued here.
  const { rows } = await pool.query(
    `WITH attempt AS (
       UPDATE staff_signup_codes SET attempts=CASE WHEN digest=$2 THEN 5 ELSE attempts+1 END
       WHERE id=$1 AND created_by=$3 AND attempts<5 AND sent_at > NOW() - INTERVAL '5 minutes'
       RETURNING phone, password_hash, salt, created_by, digest
     )
     INSERT INTO staff_accounts (username, password_hash, salt, created_by, phone_verified_at)
       SELECT phone, password_hash, salt, created_by, NOW() FROM attempt WHERE digest=$2
     ON CONFLICT DO NOTHING RETURNING id, username, enabled`,
    [challengeId, otpDigest(challengeId, code), req.admin.username])
  if (!rows.length) fail('Invalid, expired or already used code. Check the code or request a new one.')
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

function mobile(value) {
  const match = /^(?:\+?91|0)?([6-9]\d{9})$/.exec(text(value).replace(/[ ()-]/g, ''))
  return match ? '+91' + match[1] : null
}

function otpDigest(id, code) {
  return createHmac('sha256', config.jwtSecret).update('staff:' + id + ':' + code).digest('hex')
}

function startSession(res, staff) {
  const token = jwt.sign({ id: staff.id, version: staff.version }, config.jwtSecret, { ...claims, expiresIn: '8h' })
  res.cookie(cookie, token, { ...options, maxAge: 8 * 3600000 }).json({ username: staff.username })
}

const loginLimit = rateLimit({ limit: 12, windowMs: 900000, skipSuccessfulRequests: true,
  message: { message: 'Too many attempts. Try again in 15 minutes.' } })
router.post('/staff/login', loginLimit, async (req, res) => {
  const { password } = req.body
  if (typeof password !== 'string' || password.length > 256) fail('Invalid credentials.', 401)
  const input = text(req.body.username).toLowerCase()
  // Legacy usernames never included '+'. Prefer a normalized phone for new accounts.
  const { rows: [staff] } = await pool.query(
    'SELECT * FROM staff_accounts WHERE username=$1 OR username=$2 ORDER BY (username=$1) DESC LIMIT 1',
    [mobile(input) || input, input])
  const hash = await derive(password, staff?.salt || 'missing-account', 64)
  if (!staff?.enabled || !timingSafeEqual(hash, Buffer.from(staff.password_hash, 'hex'))) fail('Invalid credentials.', 401)
  startSession(res, staff)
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

router.get('/staff/users', listUsers)
router.get('/staff/students', listStudents)
registerInviteRoutes(router, '/staff/class-links', studentScope)

function selectionToken(kind, item) {
  return createHmac('sha256', config.jwtSecret)
    .update(JSON.stringify(['staff-selection', kind, String(item.id), item.title, Number(item.amount)])).digest('hex')
}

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
    items[kind] = rows.map(item => ({ id: String(item.id), title: item.title, selection: selectionToken(kind, item), deleteAt: item.delete_at }))
  }
  res.json(items)
})

async function customer(db, lookup) {
  const key = text(lookup)
  if (!key || key.length > 320) fail('Enter the registered email or customer ID.')
  const { rows: [user] } = await db.query(
    `SELECT id, registration_code AS "registrationCode", full_name AS name, email, COALESCE(whatsapp_number, phone) AS phone, city, country,
      firebase_uid IS NOT NULL AS linked FROM user_accounts
      WHERE NOT is_blocked AND (lower(email)=lower($1) OR registration_code=upper($1))`, [key])
  if (!user) fail('No active account found. Check the email or customer ID.', 404)
  return user
}

router.post('/staff/customer', async (req, res) => {
  const { id, name, registrationCode, linked, phone } = await customer(pool, req.body.lookup)
  res.json({ id: String(id), name, registrationCode, linked, hasPhone: Boolean(phone) })
})

async function receipts(staffId, search = '') {
  const { rows } = await pool.query(
    `SELECT r.id, r.kind, r.title, r.customer_name AS name, r.phone, a.registration_code AS "registrationCode",
            ${staffId == null ? `r.amount, r.method, COALESCE(r.reference, parent.reference) AS reference,
              r.amount + child.amount AS "combinedTotal", r.linked_by_admin AS "linkedByAdmin",` : ''}
            COALESCE(r.shared_receipt_id, child.id) AS "pairedId",
            r.created_at AS "createdAt", s.username
     FROM staff_receipts r JOIN staff_accounts s ON s.id=r.staff_id
     LEFT JOIN user_accounts a ON a.id=r.user_id
     LEFT JOIN staff_receipts parent ON parent.id=r.shared_receipt_id
     LEFT JOIN staff_receipts child ON child.shared_receipt_id=r.id
     WHERE ($1::bigint IS NULL OR r.staff_id=$1)
       AND ($2='' OR r.id::text=$2 OR COALESCE(r.reference,parent.reference)=$2)
     ORDER BY r.id DESC LIMIT 100`, [staffId, search])
  return rows
}
router.get('/staff/receipts', async (req, res) => res.json(await receipts(req.staff.id)))
router.get('/admin/staff/receipts', async (req, res) => res.json(await receipts(null, text(req.query.search).slice(0,80).toUpperCase())))

function contact(body, user) {
  const name = text(user?.name || body.name)
  if (!user) {
    if (!name || name.length > 120) fail('Enter the customer’s name.')
    const { phone, city, country } = guestContact(body)
    return { name, phone, city, country, email: '' }
  }
  const email = text(user.email).toLowerCase()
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
  const { kind, method, userId } = body
  const reference = method === 'CASH' ? null : text(body.reference).toUpperCase()
  if (body.deeksha !== undefined && (kind !== 'class' || !body.deeksha)) fail('Choose one class and one Deeksha.')
  if (!['CASH', 'UPI', 'BANK_TRANSFER'].includes(method) || (method !== 'CASH' && !/^[A-Z0-9._/-]{4,80}$/.test(reference))) fail('Check the payment method and reference.')
  if (body.confirmed !== true) fail('Confirm customer consent and payment first.')
  const auth = await db.query('SELECT id FROM staff_accounts WHERE id=$1 AND enabled AND version=$2 FOR SHARE', [staff.id, staff.version])
  if (!auth.rows.length) fail('Sign in again.', 401)
  const user = userId ? await customer(db, body.lookup) : null
  if (user && String(user.id) !== userId) fail('Account changed. Check customer again.', 409)
  if (kind === 'recording' && !user?.linked) fail('A Google-linked customer account is required to watch recordings.')
  const person = { ...contact(body, user), uid: user?.id ?? null, registrationCode: user?.registrationCode }
  const payment = { staffId: staff.id, method, reference, actor: 'Staff: ' + staff.username }
  const result = await enroll(db, person, payment, kind, body)
  if (body.deeksha) {
    result.deeksha = await enroll(db, person, { ...payment, sharedId: result.id }, 'deeksha', body.deeksha)
  }
  return result
}

async function enroll(db, person, payment, kind, body) {
  const { name, phone, email, city, country, uid } = person
  const { staffId, method, reference, actor, sharedId, admin } = payment
  const { itemId } = body
  if (typeof kind !== 'string' || !Object.hasOwn(products, kind) || !/^[1-9]\d{0,17}$/.test(text(itemId))) fail('Choose a valid program.')
  const { rows: [item] } = await db.query(products[kind] + (kind === 'recording' ? ' AND v.id=$1 FOR UPDATE OF v' : ' AND id=$1 FOR UPDATE'), [itemId])
  if (!item || selectionToken(kind, item) !== body.selection || item.title !== body.title) fail('Selection or price changed. Refresh and check again.', 409)
  if (admin && Math.round(Number(payment.total) * 100) !== Math.round(Number(payment.original) * 100) + Math.round(Number(item.amount) * 100)) {
    fail('The transfer must cover both fees exactly. Check the bank transaction.')
  }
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
    `INSERT INTO staff_receipts (staff_id, kind, item_id, title, customer_name, phone, email, user_id, amount, method, reference, shared_receipt_id, linked_by_admin)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [staffId, kind, itemId, item.title, name, phone, email, uid, item.amount, method, sharedId ? null : reference, sharedId, admin])
  const fields = [name, email, phone, city, country, uid, item.amount, item.non_refundable, method, actor, receipt.id]
  if (kind === 'class') {
    await db.query(
      `INSERT INTO class_registrations (full_name,email,phone,city,country,user_id,fee_amount,non_refundable,
       payment_method,payment_verified_by,staff_receipt_id,class_id,class_title,payer_name,payment_status,
       payment_verified_at,payment_status_updated_by,payment_status_updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$1,'VERIFIED',NOW(),$10,NOW())`, [...fields, itemId, item.title])
  } else if (kind === 'deeksha') {
    const snapshot = [{ id: itemId, title: item.title, feeAmount: Number(item.amount), nonRefundable: item.non_refundable }]
    const { rows: [submission] } = await db.query(
      `INSERT INTO deeksha_submissions (full_name,email,phone,city,country,user_id,fee_amount,non_refundable,
       payment_method,payment_verified_by,staff_receipt_id,selected_programs,amount_paise,payment_status,payment_verified_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'VERIFIED',NOW()) RETURNING id`,
      [...fields, JSON.stringify(snapshot), Math.round(Number(item.amount) * 100)])
    if (uid) await db.query('INSERT INTO deeksha_enrollments (user_id,program_id,submission_id) VALUES ($1,$2,$3)', [uid, itemId, submission.id])
  } else {
    await db.query('INSERT INTO recording_access_grants (user_id,recording_id,granted_by,staff_receipt_id) VALUES ($1,$2,$3,$4)',
      [uid, itemId, actor, receipt.id])
  }
  return { id: receipt.id, name, registrationCode: person.registrationCode, title: item.title, meetingUrl: cleanMeetingUrl(item.meeting_url) }
}

router.get('/admin/staff/link-options/:kind', async (req, res) => {
  const { kind } = req.params
  if (!['class', 'deeksha'].includes(kind)) fail('Select a class or Deeksha.')
  const { rows } = await pool.query(products[kind] + ' ORDER BY id DESC')
  res.json(rows.map(item => ({ id: String(item.id), title: item.title, amount: item.amount, selection: selectionToken(kind, item) })))
})

async function linkReceipt(db, req) {
  const { id } = req.params
  const body = req.body || {}
  if (!/^[1-9]\d{0,17}$/.test(id) || !/^\d{1,9}(\.\d{1,2})?$/.test(text(body.total)) || body.confirmed !== true) {
    fail('Check the receipt and confirm the total received.')
  }
  const { rows: [receipt] } = await db.query(`SELECT * FROM staff_receipts
    WHERE id=$1 AND shared_receipt_id IS NULL AND kind IN ('class','deeksha')
    AND method IN ('UPI','BANK_TRANSFER') AND reference IS NOT NULL FOR UPDATE`, [id])
  if (!receipt || receipt.reference !== body.reference) fail('Check the original transaction reference.', 409)
  const isClass = receipt.kind === 'class'
  const { rows: [source] } = await db.query(`SELECT city, country FROM ${isClass ? 'class_registrations' : 'deeksha_submissions'}
    WHERE staff_receipt_id=$1 AND payment_status='VERIFIED' AND user_id IS NOT DISTINCT FROM $2::bigint
    AND NOT EXISTS (SELECT 1 FROM staff_receipts WHERE shared_receipt_id=$1) FOR SHARE`, [id, receipt.user_id])
  if (!source) fail('This receipt is already linked or no longer confirmed.', 409)
  if (receipt.user_id) {
    const active = await db.query('SELECT id FROM user_accounts WHERE id=$1 AND NOT is_blocked FOR SHARE', [receipt.user_id])
    if (!active.rowCount) fail('This account is unavailable.', 409)
  }
  const admin = req.admin.username || 'admin:' + req.admin.id
  const person = { ...source, name: receipt.customer_name, email: receipt.email, phone: receipt.phone, uid: receipt.user_id }
  return enroll(db, person, { staffId: receipt.staff_id, method: receipt.method, sharedId: receipt.id,
    actor: 'Admin: ' + admin, admin, original: receipt.amount, total: body.total }, isClass ? 'deeksha' : 'class', body)
}

router.post('/admin/staff/receipts/:id/link', (req, res) => saveEnrollment(res, db => linkReceipt(db, req)))
router.post('/staff/registrations', (req, res) => saveEnrollment(res, db => register(db, req.staff, req.body)))

async function saveEnrollment(res, action) {
  const db = await pool.connect()
  try {
    await db.query('BEGIN')
    const result = await action(db)
    await db.query('COMMIT')
    res.status(201).json(result)
  } catch (error) {
    await db.query('ROLLBACK')
    if (error.code === '23505') fail('This payment reference or enrollment is already recorded.', 409)
    throw error
  } finally {
    db.release()
  }
}
