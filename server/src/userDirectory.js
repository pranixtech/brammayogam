import { pool } from './db.js'
import { getCountryOptions } from './data/countries.js'

const PAGE_SIZE = 25
const programNames = `(SELECT string_agg(COALESCE(NULLIF(p->>'title',''), 'Program #' || (p->>'id')), ', ')
  FROM jsonb_array_elements(selected_programs) p)`

// Entries are contact records, not proof of account ownership. Never merge a
// guest into a registered account, even if their contact details are identical.
const directory = admin => `
  WITH entries AS (
    SELECT user_id, full_name, phone, email, city, country, created_at,
      'Class' AS kind, COALESCE(NULLIF(class_title,''),'General enquiry') AS title,
      staff_receipt_id, payment_status IN ('VERIFIED','APPROVED') AS confirmed
    FROM class_registrations
    UNION ALL
    SELECT user_id, COALESCE(guest_name,''), COALESCE(guest_phone,''), '', COALESCE(guest_city,''), country,
      checkout_at, 'Personal class', title, NULL, paid_at IS NOT NULL
    FROM personal_classes WHERE checkout_at IS NOT NULL
    UNION ALL
    SELECT user_id, full_name, phone, email, city, country, created_at,
      'Deeksha', ${programNames}, staff_receipt_id, payment_status='VERIFIED'
    FROM deeksha_submissions
    UNION ALL
    SELECT user_id, donor_name, phone, email, '', '', created_at, 'Donation', '', NULL, status='VERIFIED'
    FROM donations
    UNION ALL
    SELECT user_id, full_name, phone, email, city, country, created_at, 'Class checkout', class_title, NULL, false
    FROM class_registration_payment_orders WHERE registration_id IS NULL AND status='CREATED'
    UNION ALL
    SELECT user_id, full_name, phone, email, city, country, created_at, 'Deeksha checkout', ${programNames}, NULL, false
    FROM deeksha_payment_orders WHERE submission_id IS NULL AND status='CREATED'
    UNION ALL
    SELECT user_id, customer_name, phone, email, '', '', created_at, 'Recording', title, id, true
    FROM staff_receipts WHERE kind='recording'
    UNION ALL
    SELECT o.user_id, '', '', '', '', '', o.created_at, 'Recording',
      concat_ws(' · ', c.title, NULLIF(o.recording_title,'')), NULL, o.paid_at IS NOT NULL
    FROM recording_orders o JOIN upcoming_classes c ON c.id=o.class_id
  ), contacts AS (
    SELECT e.*, ${admin ? 's.username' : "CASE WHEN r.id IS NOT NULL THEN 'Staff' END"} AS staff,
      CASE WHEN e.user_id IS NULL THEN jsonb_build_array(
        lower(trim(e.full_name)), regexp_replace(e.phone,'[^0-9]','','g'), lower(trim(e.email))
      ) END AS guest_key
    FROM entries e
    LEFT JOIN staff_receipts r ON r.id=e.staff_receipt_id
    ${admin ? 'LEFT JOIN staff_accounts s ON s.id=r.staff_id' : ''}
  ), history AS (
    SELECT user_id, guest_key, min(created_at) AS first_seen,
      (array_agg(full_name ORDER BY created_at DESC))[1] AS name,
      (array_agg(phone ORDER BY created_at DESC) FILTER (WHERE phone<>''))[1] AS phone,
      (array_agg(phone ORDER BY created_at DESC) FILTER (WHERE kind<>'Donation' AND phone<>''))[1] AS whatsapp,
      (array_agg(email ORDER BY created_at DESC))[1] AS email,
      (array_agg(city ORDER BY created_at DESC) FILTER (WHERE city<>''))[1] AS city,
      (array_agg(country ORDER BY created_at DESC) FILTER (WHERE country<>''))[1] AS country,
      json_agg(json_build_object('kind',kind,'title',title,'date',created_at,
        'confirmed',confirmed,'staff',staff,'name',full_name) ORDER BY created_at DESC) AS activities
    FROM contacts GROUP BY user_id, guest_key
  )`

export async function listUsers(request, response) {
  const search = String(request.query.search ?? '').trim()
  const page = Number(request.query.page ?? 1)
  const type = request.query.type ?? 'all'
  if (!['all','registered','guests'].includes(type) || search.length > 100 || !Number.isSafeInteger(page) || page < 1 || page > 100000) {
    return response.status(400).json({ message: 'Enter a valid filter, search and page number.' })
  }
  const digits = /^[+\d() .-]+$/.test(search) ? search.replace(/\D/g, '') : ''
  const countryCodes = search ? [...new Set(['en', 'ta'].flatMap(language => getCountryOptions(language)
    .filter(({ code, label }) => code.toLowerCase().includes(search.toLowerCase()) || label.toLowerCase().includes(search.toLowerCase()))
    .map(({ code }) => code)))] : []
  const filter = { all: 'TRUE', registered: 'a.id IS NOT NULL', guests: 'a.id IS NULL' }[type]
  const { rows } = await pool.query(`${directory(Boolean(request.admin))}, people AS (
    SELECT a.id, a.id IS NULL AS guest, a.registration_code AS "registrationCode",
      COALESCE(a.full_name,h.name) AS "fullName", COALESCE(NULLIF(a.phone,''),h.phone) AS phone,
      CASE WHEN a.id IS NULL THEN h.whatsapp ELSE a.whatsapp_number END AS "whatsappNumber",
      COALESCE(NULLIF(a.email,''),h.email) AS email, COALESCE(NULLIF(a.city,''),h.city) AS city,
      COALESCE(NULLIF(a.country,''),h.country) AS country, COALESCE(a.created_at,h.first_seen) AS "createdAt",
      a.is_blocked AS "isBlocked", h.guest_key, COALESCE(h.activities,'[]'::json) AS activities
      ${request.admin ? ', a.blocked_reason AS "blockedReason", a.blocked_at AS "blockedAt", a.blocked_by AS "blockedBy"' : ''}
    FROM user_accounts a FULL JOIN history h ON a.id=h.user_id
    WHERE ${filter}
  )
  SELECT *, count(*) OVER()::int AS total FROM people
  WHERE $1='' OR strpos(lower(concat_ws(' ', "registrationCode", "fullName", email, city, country)), lower($1))>0
    OR ($2<>'' AND (strpos(regexp_replace(phone,'[^0-9]','','g'),$2)>0
      OR strpos(regexp_replace("whatsappNumber",'[^0-9]','','g'),$2)>0))
    OR country=ANY($3::text[])
  ORDER BY "createdAt" DESC, id DESC, guest_key LIMIT $4 OFFSET $5`,
  [search, digits, countryCodes, PAGE_SIZE, (page - 1) * PAGE_SIZE])
  const total = rows[0]?.total ?? 0
  const users = rows.map(row => {
    delete row.guest_key
    delete row.total
    return { ...row, id: row.id == null ? null : String(row.id) }
  })
  response.set('Cache-Control', 'private, no-store').json({ users, total, page, hasMore: page * PAGE_SIZE < total })
}
