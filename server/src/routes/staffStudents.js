import { pool } from '../db.js'
import { recipientFor } from '../classLinkWhatsApp.js'

// One row per enrollment. Keep price-bearing program snapshots out of staff responses.
const sources = {
  class: `SELECT r.id, r.full_name, r.phone, r.email, r.city, r.country, r.created_at, r.payment_status,
    a.registration_code, a.whatsapp_number, r.attendee_phone, r.attendee_relation, r.class_id::text AS program_id,
    COALESCE(c.title, r.class_title) AS title, c.id IS NOT NULL AND c.deleted_at IS NULL AS active
    FROM class_registrations r LEFT JOIN user_accounts a ON a.id=r.user_id
    LEFT JOIN upcoming_classes c ON c.id=r.class_id
    WHERE r.payment_status IN ('VERIFIED','APPROVED') AND r.class_id IS NOT NULL`,
  deeksha: `SELECT r.id, r.full_name, r.phone, r.email, r.city, r.country, r.created_at, r.payment_status,
    a.registration_code, a.whatsapp_number, NULL::text AS attendee_phone, p->>'id' AS program_id, COALESCE(c.title,p->>'title') AS title,
    COALESCE(c.is_published,false) AS active
    FROM deeksha_submissions r LEFT JOIN user_accounts a ON a.id=r.user_id
    CROSS JOIN LATERAL jsonb_array_elements(r.selected_programs) p
    LEFT JOIN deeksha_programs c ON c.id::text=p->>'id'
    WHERE r.payment_status='VERIFIED' AND p->>'id' ~ '^[1-9][0-9]*$'`,
}

export function studentScope({ kind, classId = '', search = '' }) {
  if (typeof kind !== 'string' || !Object.hasOwn(sources, kind)
    || typeof classId !== 'string' || (classId && !/^[1-9]\d{0,17}$/.test(classId))
    || typeof search !== 'string' || search.length > 100) {
    throw Object.assign(new Error('Check student filters.'), { statusCode: 400 })
  }
  const sql = `SELECT * FROM (${sources[kind]}) students
    WHERE ($1='' OR program_id=$1)
      AND strpos(lower(concat_ws(' ',registration_code,full_name,phone,whatsapp_number,email,city,title,attendee_phone)),lower($2))>0`
  return { kind, classId, sql, values: [classId, search.trim()] }
}

export async function listStudents(req, res) {
  const { sql, values, kind } = studentScope(req.query)
  const page = Number(req.query.page || 1)
  if (!Number.isInteger(page) || page < 1 || page > 100000) return res.status(400).json({ message: 'Invalid page.' })
  const { rows: programs } = await pool.query(`SELECT program_id AS id, max(title) AS title
    FROM (${sources[kind]}) students GROUP BY program_id ORDER BY title`)
  const { rows } = await pool.query(`${sql} ORDER BY id DESC, program_id LIMIT 26 OFFSET $3`, [...values, (page-1)*25])
  res.json({ programs, more: rows.length > 25, students: rows.slice(0,25).map(row => ({
    id: String(row.id), name: row.full_name, registrationCode: row.registration_code,
    family: Boolean(row.attendee_relation && row.attendee_relation !== 'SELF'), phone: recipientFor(row), email: row.email,
    city: row.city, country: row.country, createdAt: row.created_at,
    programId: row.program_id, title: row.title, active: row.active,
  })) })
}
