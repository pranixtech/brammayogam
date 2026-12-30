import { activeRecording } from './recordingPayments.js'
import { currencyDivisors } from './registrationCurrency.js'
import { pool } from './db.js'

const pageSize = 20
const sorts = { createdAt: 'created_at', name: 'full_name', status: 'status', amount: 'fee_amount', program: "programs->0->>'title'" }

// Use the submitted record for completed payments. Also show checkout attempts
// without a submission, including failed orders and retained payment receipts.
function historySql(classes) {
  const submissions = classes ? 'class_registrations' : 'deeksha_submissions'
  const orders = classes ? 'class_registration_payment_orders' : 'deeksha_payment_orders'
  const link = classes ? 'registration_id' : 'submission_id'
  const columns = `user_id, full_name, email, phone, city, country, fee_amount, currency,
    non_refundable, razorpay_order_id, razorpay_payment_id, created_at,
    ${classes ? `payer_name, attendee_phone, attendee_relation,
      jsonb_build_array(jsonb_build_object('id', COALESCE(class_id::text, 'general'),
        'title', COALESCE(NULLIF(class_title, ''), 'General enquiry')))` : "'' AS payer_name, '' AS attendee_phone, '' AS attendee_relation, selected_programs"} AS programs`
  return `
    SELECT id::text AS submission_id, ${columns}, COALESCE(NULLIF(payment_status, ''), 'LEGACY') AS status,
      COALESCE(NULLIF(payment_method, ''), 'NONE') AS method, payment_verified_by, payment_verified_at,
      whatsapp_confirmation_status, whatsapp_confirmation_error, staff_receipt_id,
      (SELECT COALESCE(r.reference, parent.reference) FROM staff_receipts r
       LEFT JOIN staff_receipts parent ON parent.id=r.shared_receipt_id WHERE r.id = staff_receipt_id) AS staff_reference,
      ${classes ? "payment_screenshot_file_name <> ''" : 'false'} AS has_proof
    FROM ${submissions}
    UNION ALL
    SELECT NULL, ${columns}, status, 'RAZORPAY', NULL, verified_at, NULL, NULL, NULL, NULL, false
    FROM ${orders} o WHERE o.${link} IS NULL AND NOT EXISTS (
      SELECT 1 FROM ${submissions} s WHERE s.razorpay_order_id = o.razorpay_order_id
    )`
}

// Orders and receipts survive video deletion. Access grants alone are not payments.
// Aggregate legacy bundles inside the order so each charge appears only once.
function recordingHistorySql(bind) {
  return `
    SELECT NULL::text AS submission_id, p.user_id, u.full_name, u.email, u.phone, u.city, u.country,
      p.amount::numeric / COALESCE((${bind(JSON.stringify(currencyDivisors))}::jsonb ->> p.currency)::numeric, 100) AS fee_amount,
      p.currency, p.order_id AS razorpay_order_id, p.payment_id AS razorpay_payment_id,
      p.created_at, '' AS payer_name, '' AS attendee_phone,
      COALESCE((
        SELECT jsonb_agg(jsonb_build_object('id', ids.id::text, 'title', c.title || ' · ' ||
          COALESCE(NULLIF(p.recording_title, ''), NULLIF(v.title, ''), 'Video #' || ids.id)) ORDER BY ids.id)
        FROM unnest(CASE WHEN p.recording_id IS NULL THEN p.legacy_recording_ids ELSE ARRAY[p.recording_id] END) AS ids(id)
        LEFT JOIN class_recordings v ON v.id = ids.id
      ), jsonb_build_array(jsonb_build_object('id', 'legacy-' || p.class_id, 'title', c.title || ' · Legacy bundle'))) AS programs,
      CASE WHEN p.paid_at IS NULL THEN 'CREATED' ELSE 'VERIFIED' END AS status,
      'RAZORPAY' AS method, NULL::text AS payment_verified_by, p.paid_at AS payment_verified_at,
      NULL::bigint AS staff_receipt_id, NULL::text AS staff_reference, 'Customer' AS source
    FROM recording_orders p
    JOIN user_accounts u ON u.id = p.user_id
    JOIN upcoming_classes c ON c.id = p.class_id
    UNION ALL
    SELECT r.id::text, r.user_id, r.customer_name, r.email, r.phone, u.city, u.country,
      r.amount, 'INR', NULL, NULL, r.created_at, '', '',
      jsonb_build_array(jsonb_build_object('id', r.item_id::text, 'title', r.title)),
      'VERIFIED', r.method, 'Staff: ' || s.username, r.created_at, r.id, r.reference, 'Staff'
    FROM staff_receipts r
    JOIN staff_accounts s ON s.id = r.staff_id
    LEFT JOIN user_accounts u ON u.id = r.user_id
    WHERE r.kind = 'recording'`
}

// Only select invoice-facing fields for the signed-in customer. Include the
// original order after settlement through its submission, never as a second bill.
function invoiceRecords(kind, bind) {
  const recordings = kind === 'recordings'
  const records = recordings ? recordingHistorySql(bind) : historySql(kind === 'classes')
  const orders = recordings ? 'recording_orders' : kind === 'classes' ? 'class_registration_payment_orders' : 'deeksha_payment_orders'
  return `SELECT h.*, o.invoice_id, u.registration_code AS "registrationCode",
      COALESCE(NULLIF(h.phone, ''), u.whatsapp_number, u.phone) AS billing_phone,
      COALESCE(NULLIF(h.email, ''), u.email) AS billing_email
    FROM (${records}) h
    LEFT JOIN user_accounts u ON u.id=h.user_id
    LEFT JOIN ${orders} o ON o.${recordings ? 'order_id' : 'razorpay_order_id'}=h.razorpay_order_id`
}

export async function accountInvoices(userId) {
  const params = [userId]
  const bind = value => '$' + params.push(value)
  const sources = ['classes', 'deeksha', 'recordings'].map(kind => `
    SELECT '${kind}' AS kind, submission_id, full_name, payer_name, method, status,
      fee_amount, currency, created_at, payment_verified_at, invoice_id, razorpay_payment_id,
      razorpay_order_id, staff_receipt_id, "registrationCode", billing_phone, billing_email,
      (SELECT json_agg(json_build_object('title', p->>'title')) FROM jsonb_array_elements(programs) p) AS programs
    FROM (${invoiceRecords(kind, bind)}) invoices
    WHERE user_id=$1 AND fee_amount>0 AND
      (status='VERIFIED' OR (status='CREATED' AND invoice_id IS NOT NULL))`)
  sources.push(`
    SELECT 'personal', NULL, u.full_name, u.full_name, 'RAZORPAY',
      CASE WHEN p.paid_at IS NULL THEN 'CREATED' ELSE 'VERIFIED' END,
      p.fee_amount, p.currency, p.checkout_at, p.paid_at, p.invoice_id,
      p.razorpay_payment_id, p.razorpay_order_id, NULL, u.registration_code,
      COALESCE(u.whatsapp_number, u.phone), u.email, json_build_array(json_build_object('title', p.title))
    FROM personal_classes p JOIN user_accounts u ON u.id=p.user_id
    WHERE p.user_id=$1 AND (p.invoice_id IS NOT NULL OR p.paid_at IS NOT NULL)`)
  const { rows } = await pool.query(sources.join(' UNION ALL ') + ' ORDER BY created_at DESC', params)
  return rows
}

export async function paymentHistory(query, page, dateFrom, dateTo) {
  const { kind, source = '', activity = 'all', search = '', program = '', status = '', method = '', currency = '', country = '',
    sortBy = 'createdAt', direction = 'desc' } = query
  if (!['current', 'completed', 'all'].includes(activity) || !['classes', 'deeksha', 'recordings'].includes(kind) ||
      (source !== '' && (kind !== 'recordings' || !['Staff', 'Customer'].includes(source))) || !page || dateFrom === null || dateTo === null ||
      (dateFrom && dateTo && dateFrom > dateTo) || !Object.hasOwn(sorts, sortBy) ||
      !['asc', 'desc'].includes(direction) ||
      [search, program, status, method, currency, country, sortBy].some(v => typeof v !== 'string' || v.length > 120)) {
    throw Object.assign(new Error('Check the payment filters and date range.'), { statusCode: 400 })
  }
  const params = []
  const filters = []
  const bind = value => '$' + params.push(value)
  for (const [column, value] of Object.entries({ status, method, currency, country })) {
    if (value) filters.push(column + ' = ' + bind(value))
  }
  if (source) filters.push('source = ' + bind(source))
  if (program) filters.push(`EXISTS (SELECT 1 FROM jsonb_array_elements(programs) p WHERE p->>'id' = ${bind(program)})`)
  if (dateFrom) filters.push(`created_at >= (${bind(dateFrom)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`)
  if (dateTo) filters.push(`created_at < ((${bind(dateTo)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`)
  if (/^#\d+$/.test(search)) filters.push('submission_id = ' + bind(search.slice(1)))
  else if (search) filters.push(`concat_ws(' ', submission_id, invoice_id, "registrationCode", full_name, payer_name, attendee_phone, email, phone,
    city, country, programs::text, method, status, payment_verified_by, staff_reference, razorpay_order_id, razorpay_payment_id) ILIKE ${bind('%' + search + '%')}`)

  // Classify the whole transaction once, even when it covers several programs.
  const activePrograms = {
    classes: 'SELECT id::text AS id FROM upcoming_classes WHERE deleted_at IS NULL',
    deeksha: 'SELECT id::text AS id FROM deeksha_programs WHERE is_published',
    recordings: `SELECT v.id::text AS id FROM class_recordings v WHERE ${activeRecording}`,
  }[kind]
  const records = invoiceRecords(kind, bind)
  const { rows: [result] } = await pool.query(`
    WITH records AS (${records}),
    active_programs AS (${activePrograms}),
    classified AS (
      SELECT records.*, CASE
        WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(programs) p
                     JOIN active_programs a ON a.id = p->>'id') THEN 'current'
        WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(programs) p
                     WHERE p->>'id' <> 'general') THEN 'completed'
        ELSE 'unassigned'
      END AS activity FROM records
    ),
    history AS (SELECT * FROM classified ${activity === 'all' ? '' : 'WHERE activity = ' + bind(activity)}),
    filtered AS (SELECT * FROM history ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}),
    choices AS (
      SELECT DISTINCT ON (p->>'id') p->>'id' AS id, p->>'title' AS title
      FROM history CROSS JOIN LATERAL jsonb_array_elements(programs) p
      WHERE p->>'id' IS NOT NULL ORDER BY p->>'id', created_at DESC
    )
    SELECT (SELECT count(*)::int FROM filtered) AS total,
      ARRAY(SELECT row_to_json(f) FROM filtered f ORDER BY ${sorts[sortBy]} ${direction} NULLS LAST,
        created_at DESC, submission_id DESC, razorpay_order_id DESC
        LIMIT ${pageSize} OFFSET ${bind((page - 1) * pageSize)}) AS items,
      ARRAY(SELECT row_to_json(c) FROM choices c ORDER BY title, id) AS programs,
      ARRAY(SELECT DISTINCT status FROM history ORDER BY status) AS statuses,
      ARRAY(SELECT DISTINCT method FROM history ORDER BY method) AS methods,
      ARRAY(SELECT DISTINCT currency FROM history ORDER BY currency) AS currencies,
      ARRAY(SELECT DISTINCT country FROM history WHERE country <> '' ORDER BY country) AS countries
  `, params)
  return { ...result, page, pageSize }
}
