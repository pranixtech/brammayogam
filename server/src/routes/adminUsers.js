import { Router } from 'express'
import { pool } from '../db.js'
import { authenticateAdmin } from '../middleware/authenticateAdmin.js'
import { getCountryOptions } from '../../../src/data/countries.js'

const router = Router()
const PAGE_SIZE = 25
const USER_FIELDS = `id, registration_code AS "registrationCode", full_name AS "fullName", phone,
  whatsapp_number AS "whatsappNumber", email, city, country, created_at AS "createdAt",
  is_blocked AS "isBlocked", blocked_reason AS "blockedReason", blocked_at AS "blockedAt",
  blocked_by AS "blockedBy"`

function validUserId(value) {
  const id = String(value)
  return /^[1-9]\d{0,18}$/.test(id) && BigInt(id) <= 9223372036854775807n ? id : null
}

function hasControlCharacters(value) {
  return Array.from(value).some((character) => character.codePointAt(0) < 32 || character.codePointAt(0) === 127)
}

router.get('/admin/users', authenticateAdmin, async (request, response, next) => {
  const search = String(request.query.search ?? '').trim()
  const page = Number(request.query.page ?? 1)
  if (search.length > 100 || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return response.status(400).json({ message: 'Enter a valid search and page number.' })
  }
  const digits = search.replace(/\D/g, '')
  const countryCodes = search ? [...new Set(['en', 'ta'].flatMap((language) => getCountryOptions(language)
    .filter(({ code, label }) => code.toLowerCase().includes(search.toLowerCase()) || label.toLowerCase().includes(search.toLowerCase()))
    .map(({ code }) => code)))] : []
  try {
    const { rows } = await pool.query(
      `SELECT ${USER_FIELDS} FROM user_accounts
       WHERE $1 = ''
          OR strpos(lower(concat_ws(' ', registration_code, full_name, email, city, country)), lower($1)) > 0
          OR ($2 <> '' AND (strpos(coalesce(phone, ''), $2) > 0 OR strpos(coalesce(whatsapp_number, ''), $2) > 0))
          OR country = ANY($3::text[])
       ORDER BY id DESC LIMIT $4 OFFSET $5`,
      [search, digits, countryCodes, PAGE_SIZE + 1, (page - 1) * PAGE_SIZE],
    )
    response.set('Cache-Control', 'private, no-store')
    return response.json({ users: rows.slice(0, PAGE_SIZE).map((user) => ({ ...user, id: String(user.id) })), page, hasMore: rows.length > PAGE_SIZE })
  } catch (error) { return next(error) }
})

router.patch('/admin/users/:id/access', authenticateAdmin, async (request, response, next) => {
  const id = validUserId(request.params.id)
  const blocked = request.body?.blocked
  const reason = typeof request.body?.reason === 'string' ? request.body.reason.trim().replace(/\s+/g, ' ') : ''
  if (!id || typeof blocked !== 'boolean') return response.status(400).json({ message: 'Choose a valid user and access status.' })
  if (blocked && (reason.length < 3 || reason.length > 500 || hasControlCharacters(reason))) {
    return response.status(400).json({ message: 'Enter a block reason between 3 and 500 characters.' })
  }
  try {
    const { rows } = await pool.query(
      `UPDATE user_accounts SET is_blocked = $2, blocked_reason = $3,
         blocked_at = CASE WHEN $2 THEN NOW() ELSE NULL END,
         blocked_by = CASE WHEN $2 THEN $4 ELSE NULL END, updated_at = NOW()
       WHERE id = $1 RETURNING ${USER_FIELDS}`,
      [id, blocked, blocked ? reason : '', request.admin.username],
    )
    if (!rows[0]) return response.status(404).json({ message: 'User account not found.' })
    response.set('Cache-Control', 'private, no-store')
    return response.json({ user: { ...rows[0], id: String(rows[0].id) } })
  } catch (error) { return next(error) }
})

export { router as adminUsersRouter }
