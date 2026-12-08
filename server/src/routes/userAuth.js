import crypto from 'node:crypto'
import { Router } from 'express'
import rateLimit from 'express-rate-limit'
import jwt from 'jsonwebtoken'
import { config } from '../config.js'
import { pool } from '../db.js'
import { USER_COOKIE_NAME } from '../middleware/authenticateUser.js'
import { blockedAccountError, sendBlockedAccount } from '../userAccess.js'
import { dispatchWelcomeWhatsApp } from '../welcomeWhatsApp.js'

const router = Router()
const OTP_TTL_MINUTES = 5
const OTP_MAX_ATTEMPTS = 5
const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
const isProduction = process.env.NODE_ENV === 'production'
let firebaseCertificateCache = { certificates: null, expiresAt: 0 }

function isBlackSmsSmsConfigured() {
  return Boolean(config.blackSmsApiKey && config.blackSmsSenderId)
    && Number.isInteger(config.blackSmsSmsRoute)
    && config.blackSmsSmsRoute >= 1
    && config.blackSmsSmsRoute <= 9
}

const otpRequestLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 6,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many OTP requests. Please wait and try again.' },
})

const otpVerifyLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many OTP verification attempts. Please wait and try again.' },
})

const passwordLoginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many login attempts. Please wait and try again.' },
})

const googleSignInLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many Google sign-in attempts. Please wait and try again.' },
})

function normalizePhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return digits.length >= 8 && digits.length <= 15 ? digits : null
}

function cleanName(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ')
  return name.length >= 2 && name.length <= 120 ? name : null
}

function cleanEmail(value) {
  const email = String(value ?? '').trim().toLowerCase()
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

function cleanPassword(value) {
  const password = typeof value === 'string' ? value : ''
  return password.length >= 8 && password.length <= 128 ? password : null
}

function derivePasswordHash(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (error, derivedKey) => {
      if (error) reject(error)
      else resolve(derivedKey.toString('hex'))
    })
  })
}

function cleanCity(value) {
  const city = String(value ?? '').trim().replace(/\s+/g, ' ')
  return city.length >= 1 && city.length <= 100 ? city : null
}

function otpHash(challengeId, otp) {
  return crypto.createHmac('sha256', config.jwtSecret).update(`${challengeId}:${otp}`).digest('hex')
}

function safeEqual(first, second) {
  const firstBuffer = Buffer.from(String(first))
  const secondBuffer = Buffer.from(String(second))
  return firstBuffer.length === secondBuffer.length && crypto.timingSafeEqual(firstBuffer, secondBuffer)
}

function blackSmsRecipient(phone) {
  return phone.startsWith('91') && phone.length === 12 ? phone.slice(2) : null
}

async function sendOtpByBlackSms(phone, otp) {
  if (!isBlackSmsSmsConfigured()) {
    if (!isProduction) return { delivered: false }
    throw Object.assign(new Error('SMS OTP delivery is not configured. Contact the site administrator.'), { statusCode: 503 })
  }

  const recipient = blackSmsRecipient(phone)
  if (!recipient) {
    throw Object.assign(new Error('SMS verification is currently available for Indian mobile numbers only.'), { statusCode: 400 })
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12_000)
  try {
    const response = await fetch('https://blacksms.in/sms', {
      method: 'POST',
      headers: {
        Authorization: config.blackSmsApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        sender_id: config.blackSmsSenderId,
        variables_values: otp,
        numbers: recipient,
        route: config.blackSmsSmsRoute,
      }),
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok || Number(payload.status) !== 1) {
      throw Object.assign(new Error(payload.message || 'SMS OTP could not be sent. Please try again.'), { statusCode: 502 })
    }
    return { delivered: true, provider: 'BLACKSMS' }
  } catch (error) {
    if (error.name === 'AbortError') {
      throw Object.assign(new Error('SMS OTP delivery timed out. Please try again.'), { statusCode: 504 })
    }
    throw error
  } finally {
    clearTimeout(timeout)
  }
}

function setUserCookie(response, user) {
  const token = jwt.sign({ id: String(user.id), phone: user.phone, name: user.full_name, role: 'user' }, config.jwtSecret, {
    algorithm: 'HS256',
    issuer: 'brahmam-foundation',
    audience: 'brahmam-user',
    expiresIn: '30d',
  })
  response.cookie(USER_COOKIE_NAME, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    maxAge: 30 * 24 * 60 * 60 * 1000,
    path: '/',
  })
}

function firebaseCertificateMaxAge(cacheControl) {
  const seconds = Number(String(cacheControl ?? '').match(/(?:^|,)\s*max-age=(\d+)/i)?.[1])
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 24 * 60 * 60) : 60 * 60
}

async function firebaseCertificates(forceRefresh = false) {
  if (!forceRefresh && firebaseCertificateCache.certificates && firebaseCertificateCache.expiresAt > Date.now()) {
    return firebaseCertificateCache.certificates
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 10_000)
  try {
    const response = await fetch(FIREBASE_CERTS_URL, { signal: controller.signal })
    if (!response.ok) throw new Error('Firebase public certificates could not be loaded.')
    const certificates = await response.json()
    if (!certificates || typeof certificates !== 'object' || Array.isArray(certificates)) {
      throw new Error('Firebase public certificates are invalid.')
    }
    firebaseCertificateCache = {
      certificates,
      expiresAt: Date.now() + firebaseCertificateMaxAge(response.headers.get('cache-control')) * 1000,
    }
    return certificates
  } finally {
    clearTimeout(timeout)
  }
}

async function verifyFirebaseGoogleToken(idToken) {
  if (!config.firebaseProjectId) {
    throw Object.assign(new Error('Google sign-in is not configured. Contact the site administrator.'), { statusCode: 503 })
  }
  if (typeof idToken !== 'string' || idToken.length < 100 || idToken.length > 10_000) {
    throw Object.assign(new Error('Google sign-in token is invalid.'), { statusCode: 401 })
  }

  const decoded = jwt.decode(idToken, { complete: true })
  const keyId = decoded?.header?.kid
  if (decoded?.header?.alg !== 'RS256' || typeof keyId !== 'string' || !keyId) {
    throw Object.assign(new Error('Google sign-in token is invalid.'), { statusCode: 401 })
  }
  let certificates = await firebaseCertificates()
  let certificate = certificates[keyId]
  if (typeof certificate !== 'string') {
    certificates = await firebaseCertificates(true)
    certificate = certificates[keyId]
  }
  if (typeof certificate !== 'string' || !certificate.includes('BEGIN CERTIFICATE')) {
    throw Object.assign(new Error('Google sign-in token key is not recognized. Please try again.'), { statusCode: 401 })
  }

  const identity = jwt.verify(idToken, certificate, {
    algorithms: ['RS256'],
    audience: config.firebaseProjectId,
    issuer: `https://securetoken.google.com/${config.firebaseProjectId}`,
  })
  const now = Math.floor(Date.now() / 1000)
  if (
    typeof identity.sub !== 'string'
    || identity.sub.length < 1
    || identity.sub.length > 128
    || typeof identity.iat !== 'number'
    || identity.iat > now + 300
    || typeof identity.auth_time !== 'number'
    || identity.auth_time > now + 300
    || identity.firebase?.sign_in_provider !== 'google.com'
    || identity.email_verified !== true
  ) {
    throw Object.assign(new Error('Google sign-in token is invalid.'), { statusCode: 401 })
  }
  return identity
}

router.post('/auth/firebase/google', googleSignInLimiter, async (request, response, next) => {
  const mode = String(request.body?.mode ?? '').trim().toUpperCase()
  if (!['LOGIN', 'REGISTER'].includes(mode)) {
    return response.status(400).json({ message: 'Choose Google login or registration.' })
  }

  let city = ''
  let country = ''
  let whatsappNumber = null
  let registrationPassword = null
  if (mode === 'REGISTER') {
    city = cleanCity(request.body?.city)
    country = String(request.body?.country ?? '').trim().toUpperCase()
    whatsappNumber = normalizePhone(request.body?.whatsappNumber)
    registrationPassword = cleanPassword(request.body?.password)
    if (!city || !/^[A-Z]{2}$/.test(country)) {
      return response.status(400).json({ message: 'Select your city and country.' })
    }
    if (!whatsappNumber) {
      return response.status(400).json({ message: 'Enter a valid WhatsApp number with country code.' })
    }
    if (!registrationPassword) {
      return response.status(400).json({ message: 'Choose a password with at least 8 characters.' })
    }
  }

  try {
    const identity = await verifyFirebaseGoogleToken(request.body?.idToken)
    const email = cleanEmail(identity.email)
    const fullName = cleanName(identity.name) || email?.split('@')[0]
    if (!email || !fullName) return response.status(401).json({ message: 'Google account profile is incomplete.' })
    const passwordSalt = mode === 'REGISTER' ? crypto.randomBytes(16).toString('hex') : null
    const passwordHash = mode === 'REGISTER' ? await derivePasswordHash(registrationPassword, passwordSalt) : null

    const client = await pool.connect()
    let user
    let createdAccount = false
    try {
      await client.query('BEGIN')
      const byFirebase = await client.query(
        'SELECT id, full_name, phone, whatsapp_number, email, firebase_uid, is_blocked, blocked_reason FROM user_accounts WHERE firebase_uid = $1 FOR UPDATE',
        [identity.sub],
      )
      const byEmail = await client.query(
        'SELECT id, full_name, phone, whatsapp_number, email, firebase_uid, is_blocked, blocked_reason FROM user_accounts WHERE lower(email) = lower($1) FOR UPDATE',
        [email],
      )
      if (byFirebase.rows[0] && byEmail.rows[0] && String(byFirebase.rows[0].id) !== String(byEmail.rows[0].id)) {
        throw Object.assign(new Error('This Google identity conflicts with an existing account.'), { statusCode: 409 })
      }

      const existing = byFirebase.rows[0] || byEmail.rows[0]
      if (existing?.is_blocked) throw blockedAccountError(existing.blocked_reason)
      if (!existing && mode !== 'REGISTER') {
        throw Object.assign(new Error('No account is linked to this Google email. Register first.'), { statusCode: 404 })
      }

      if (existing) {
        const updated = await client.query(
          `UPDATE user_accounts
              SET firebase_uid = $1,
                  email = $2,
                  email_verified_at = COALESCE(email_verified_at, NOW()),
                  whatsapp_number = CASE WHEN $3 = 'REGISTER' THEN $4 ELSE whatsapp_number END,
                  city = CASE WHEN $3 = 'REGISTER' THEN $5 ELSE city END,
                  country = CASE WHEN $3 = 'REGISTER' THEN $6 ELSE country END,
                  password_hash = CASE WHEN $3 = 'REGISTER' THEN $7 ELSE password_hash END,
                  password_salt = CASE WHEN $3 = 'REGISTER' THEN $8 ELSE password_salt END,
                  updated_at = NOW()
            WHERE id = $9
            RETURNING id, full_name, phone, whatsapp_number, email, created_at`,
          [identity.sub, email, mode, whatsappNumber, city || null, country || null, passwordHash, passwordSalt, existing.id],
        )
        user = updated.rows[0]
      } else {
        const created = await client.query(
          `INSERT INTO user_accounts
             (full_name, email, firebase_uid, whatsapp_number, city, country, password_hash, password_salt,
              email_verified_at, welcome_whatsapp_status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW(), 'PENDING')
           RETURNING id, full_name, phone, whatsapp_number, email, created_at`,
          [fullName, email, identity.sub, whatsappNumber, city, country, passwordHash, passwordSalt],
        )
        user = created.rows[0]
        createdAccount = true
      }
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }

    setUserCookie(response, user)
    if (createdAccount) {
      void dispatchWelcomeWhatsApp(user.id).catch((error) => {
        console.error(`Welcome WhatsApp message failed for user ${user.id}:`, error.message)
      })
    }
    return response.json({
      user: {
        id: String(user.id),
        fullName: user.full_name,
        phone: user.phone ? `+${user.phone}` : null,
        whatsappNumber: user.whatsapp_number ? `+${user.whatsapp_number}` : null,
        email: user.email ?? null,
      },
    })
  } catch (error) {
    if (error.statusCode) return response.status(error.statusCode).json({ code: error.code, message: error.message })
    if (['JsonWebTokenError', 'TokenExpiredError', 'NotBeforeError'].includes(error.name)) {
      return response.status(401).json({ message: 'Google sign-in token is invalid or expired.' })
    }
    return next(error)
  }
})

router.post('/auth/otp/request', otpRequestLimiter, async (request, response, next) => {
  const phone = normalizePhone(request.body?.phone)
  const verificationMethod = String(request.body?.verificationMethod ?? 'SMS').trim().toUpperCase()
  const purpose = String(request.body?.purpose ?? '').trim().toUpperCase()
  const fullName = purpose === 'REGISTER' ? cleanName(request.body?.fullName) : ''
  const password = ['REGISTER', 'LOGIN'].includes(purpose) ? cleanPassword(request.body?.password) : ''
  const city = purpose === 'REGISTER' ? cleanCity(request.body?.city) : ''
  const country = purpose === 'REGISTER' ? String(request.body?.country ?? '').trim().toUpperCase() : ''
  const emailInput = String(request.body?.email ?? '').trim()
  const requestedEmail = cleanEmail(emailInput)
  if (!['REGISTER', 'LOGIN'].includes(purpose)) return response.status(400).json({ message: 'Choose registration or password reset.' })
  if (verificationMethod !== 'SMS') return response.status(400).json({ message: 'Indian account verification currently uses SMS OTP.' })
  if (purpose === 'REGISTER' && !fullName) return response.status(400).json({ message: 'Enter your full name.' })
  if (!password) return response.status(400).json({ message: 'Choose a password with at least 8 characters.' })
  if (purpose === 'REGISTER' && (!city || country !== 'IN')) return response.status(400).json({ message: 'Use Google registration for countries outside India.' })
  if (purpose === 'REGISTER' && !requestedEmail) return response.status(400).json({ message: 'Enter a valid email address.' })
  if (!phone || !blackSmsRecipient(phone)) return response.status(400).json({ message: 'Enter a valid Indian mobile number.' })

  try {
    const lookup = await pool.query('SELECT id, phone, email, is_blocked, blocked_reason FROM user_accounts WHERE phone = $1', [phone])
    const existing = lookup.rows[0]
    if (purpose === 'REGISTER') {
      const duplicate = await pool.query('SELECT id FROM user_accounts WHERE phone = $1 OR lower(email) = lower($2)', [phone, requestedEmail])
      if (duplicate.rows[0]) return response.status(409).json({ message: 'An account already exists for these details. Please log in or reset your password.' })
    } else if (!existing) return response.status(404).json({ message: 'No account was found for this contact. Please register first.' })
    else if (existing.is_blocked) return response.status(403).json({ message: 'This account is unavailable. Contact the site administrator.' })

    const deliveryChannel = verificationMethod
    const accountPhone = purpose === 'REGISTER' ? phone : existing.phone
    const email = purpose === 'REGISTER' ? requestedEmail : existing.email

    const challengeId = crypto.randomUUID()
    const otp = String(crypto.randomInt(100000, 1000000))
    const passwordSalt = crypto.randomBytes(16).toString('hex')
    const passwordHash = passwordSalt ? await derivePasswordHash(password, passwordSalt) : null
    await pool.query(
      `INSERT INTO user_otp_challenges (id, phone, email, city, country, delivery_channel, purpose, full_name, password_hash, password_salt, otp_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW() + INTERVAL '${OTP_TTL_MINUTES} minutes')`,
      [challengeId, accountPhone, email, city || null, country || null, deliveryChannel, purpose, fullName || '', passwordHash, passwordSalt, otpHash(challengeId, otp)],
    )
    try {
      await sendOtpByBlackSms(accountPhone, otp)
    } catch (error) {
      await pool.query('DELETE FROM user_otp_challenges WHERE id = $1', [challengeId]).catch(() => undefined)
      throw error
    }
    await pool.query(
      `DELETE FROM user_otp_challenges
       WHERE (expires_at < NOW() - INTERVAL '1 day' OR consumed_at IS NOT NULL)
         AND id <> $1`,
      [challengeId],
    ).catch(() => undefined)
    return response.status(201).json({
      challengeId,
      destination: `+${accountPhone}`,
      expiresInSeconds: OTP_TTL_MINUTES * 60,
      deliveryChannel,
      otpProvider: 'BLACKSMS',
      ...(!isProduction && !isBlackSmsSmsConfigured() ? { devOtp: otp } : {}),
    })
  } catch (error) {
    if (error.statusCode) return response.status(error.statusCode).json({ message: error.message })
    return next(error)
  }
})

router.post('/auth/otp/verify', otpVerifyLimiter, async (request, response, next) => {
  const challengeId = String(request.body?.challengeId ?? '').trim()
  const otp = String(request.body?.otp ?? '').trim()
  const whatsappNumber = normalizePhone(request.body?.whatsappNumber)
  if (!/^[0-9a-f-]{36}$/i.test(challengeId) || !/^\d{6}$/.test(otp)) {
    return response.status(400).json({ message: 'Enter the six-digit OTP.' })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const { rows } = await client.query('SELECT * FROM user_otp_challenges WHERE id = $1 FOR UPDATE', [challengeId])
    const challenge = rows[0]
    if (!challenge || challenge.consumed_at) {
      await client.query('ROLLBACK')
      return response.status(400).json({ message: 'This OTP request is no longer valid. Request a new code.' })
    }
    if (challenge.delivery_channel !== 'SMS') {
      await client.query('ROLLBACK')
      return response.status(400).json({ message: 'This earlier verification request is no longer supported. Request a new SMS OTP.' })
    }
    if (new Date(challenge.expires_at).getTime() <= Date.now()) {
      await client.query('ROLLBACK')
      return response.status(400).json({ message: 'This OTP has expired. Request a new code.' })
    }
    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      await client.query('ROLLBACK')
      return response.status(429).json({ message: 'Too many incorrect attempts. Request a new OTP.' })
    }
    if (!safeEqual(challenge.otp_hash, otpHash(challengeId, otp))) {
      await client.query('UPDATE user_otp_challenges SET attempts = attempts + 1 WHERE id = $1', [challengeId])
      await client.query('COMMIT')
      return response.status(400).json({ message: 'The OTP is incorrect.' })
    }

    let user
    if (challenge.purpose === 'REGISTER') {
      if (!whatsappNumber) {
        await client.query('ROLLBACK')
        return response.status(400).json({ message: 'Enter a valid WhatsApp number.' })
      }
      if (!challenge.password_hash || !challenge.password_salt) {
        await client.query('ROLLBACK')
        return response.status(400).json({ message: 'This registration request is incomplete. Please register again.' })
      }
      const result = await client.query(
        `INSERT INTO user_accounts (full_name, phone, whatsapp_number, email, city, country, password_hash, password_salt,
          phone_verified_at, email_verified_at, welcome_whatsapp_status)
         VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           CASE WHEN $9 = 'SMS' THEN NOW() ELSE NULL END,
           CASE WHEN $9 = 'EMAIL' THEN NOW() ELSE NULL END,
           'PENDING'
         )
         RETURNING id, full_name, phone, whatsapp_number, email, created_at`,
        [challenge.full_name, challenge.phone, whatsappNumber, challenge.email, challenge.city, challenge.country, challenge.password_hash, challenge.password_salt, challenge.delivery_channel],
      )
      user = result.rows[0]
    } else {
      if (!challenge.password_hash || !challenge.password_salt) {
        await client.query('ROLLBACK')
        return response.status(400).json({ message: 'This password reset request is incomplete. Please try again.' })
      }
      const access = await client.query('SELECT is_blocked, blocked_reason FROM user_accounts WHERE phone = $1 FOR UPDATE', [challenge.phone])
      if (access.rows[0]?.is_blocked) {
        await client.query('ROLLBACK')
        return sendBlockedAccount(response, access.rows[0].blocked_reason)
      }
      const result = ['SMS', 'WHATSAPP'].includes(challenge.delivery_channel)
        ? await client.query('UPDATE user_accounts SET password_hash = $1, password_salt = $2, updated_at = NOW() WHERE phone = $3 RETURNING id, full_name, phone, whatsapp_number, email, created_at', [challenge.password_hash, challenge.password_salt, challenge.phone])
        : await client.query('UPDATE user_accounts SET password_hash = $1, password_salt = $2, updated_at = NOW() WHERE lower(email) = lower($3) RETURNING id, full_name, phone, whatsapp_number, email, created_at', [challenge.password_hash, challenge.password_salt, challenge.email])
      user = result.rows[0]
      if (!user) {
        await client.query('ROLLBACK')
        return response.status(404).json({ message: 'Account not found. Please register first.' })
      }
    }
    await client.query('UPDATE user_otp_challenges SET consumed_at = NOW() WHERE id = $1', [challengeId])
    await client.query('COMMIT')
    setUserCookie(response, user)
    if (challenge.purpose === 'REGISTER') {
      void dispatchWelcomeWhatsApp(user.id).catch((error) => {
        console.error(`Welcome WhatsApp message failed for user ${user.id}:`, error.message)
      })
    }
    return response.json({ user: { id: String(user.id), fullName: user.full_name, phone: user.phone ? `+${user.phone}` : null, whatsappNumber: user.whatsapp_number ? `+${user.whatsapp_number}` : null, email: user.email ?? null } })
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    return next(error)
  } finally {
    client.release()
  }
})

router.post('/auth/login', passwordLoginLimiter, async (request, response, next) => {
  const identifier = String(request.body?.identifier ?? '').trim()
  const password = cleanPassword(request.body?.password)
  const email = cleanEmail(identifier)
  const phone = normalizePhone(identifier)
  if (!password || (!email && !phone)) {
    return response.status(400).json({ message: 'Enter your mobile number or email address and password.' })
  }

  try {
    const result = email
      ? await pool.query('SELECT id, full_name, phone, whatsapp_number, email, password_hash, password_salt, is_blocked, blocked_reason, created_at FROM user_accounts WHERE lower(email) = lower($1)', [email])
      : await pool.query('SELECT id, full_name, phone, whatsapp_number, email, password_hash, password_salt, is_blocked, blocked_reason, created_at FROM user_accounts WHERE phone = $1', [phone])
    const user = result.rows[0]
    if (!user?.password_hash || !user.password_salt) {
      return response.status(401).json({ message: 'Invalid mobile number, email address or password.' })
    }
    const candidateHash = await derivePasswordHash(password, user.password_salt)
    if (!safeEqual(candidateHash, user.password_hash)) {
      return response.status(401).json({ message: 'Invalid mobile number, email address or password.' })
    }
    if (user.is_blocked) return sendBlockedAccount(response, user.blocked_reason)
    setUserCookie(response, user)
    return response.json({ user: { id: String(user.id), fullName: user.full_name, phone: user.phone ? `+${user.phone}` : null, whatsappNumber: user.whatsapp_number ? `+${user.whatsapp_number}` : null, email: user.email ?? null } })
  } catch (error) {
    return next(error)
  }
})

router.get('/auth/session', async (request, response, next) => {
  const token = request.cookies[USER_COOKIE_NAME]
  if (!token) return response.status(401).json({ message: 'User authentication required.' })
  try {
    const payload = jwt.verify(token, config.jwtSecret, {
      algorithms: ['HS256'], issuer: 'brahmam-foundation', audience: 'brahmam-user',
    })
    const { rows } = await pool.query('SELECT id, full_name, phone, whatsapp_number, email, is_blocked, blocked_reason FROM user_accounts WHERE id = $1', [payload.id])
    if (!rows[0]) return response.status(401).json({ message: 'User account not found.' })
    if (rows[0].is_blocked) return sendBlockedAccount(response, rows[0].blocked_reason)
    return response.json({ user: { id: String(rows[0].id), fullName: rows[0].full_name, phone: rows[0].phone ? `+${rows[0].phone}` : null, whatsappNumber: rows[0].whatsapp_number ? `+${rows[0].whatsapp_number}` : null, email: rows[0].email ?? null } })
  } catch (error) {
    if (error.name !== 'JsonWebTokenError' && error.name !== 'TokenExpiredError') return next(error)
    return response.status(401).json({ message: 'Your login session has expired.' })
  }
})

router.post('/auth/logout', (_request, response) => {
  response.clearCookie(USER_COOKIE_NAME, { path: '/', sameSite: 'lax', secure: config.cookieSecure })
  return response.status(204).end()
})

export { router as userAuthRouter }
