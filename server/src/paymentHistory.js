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
      (SELECT r.reference FROM staff_receipts r WHERE r.id = staff_receipt_id) AS staff_reference,
      ${classes ? "payment_screenshot_file_name <> ''" : 'false'} AS has_proof
    FROM ${submissions}
    UNION ALL
    SELECT NULL, ${columns}, status, 'RAZORPAY', NULL, verified_at, NULL, NULL, NULL, NULL, false
    FROM ${orders} o WHERE o.${link} IS NULL AND NOT EXISTS (
      SELECT 1 FROM ${submissions} s WHERE s.razorpay_order_id = o.razorpay_order_id
    )`
}

export async function paymentHistory(query, page, dateFrom, dateTo) {
  const { kind, activity = 'all', search = '', program = '', status = '', method = '', currency = '', country = '',
    sortBy = 'createdAt', direction = 'desc' } = query
  if (!['current', 'completed', 'all'].includes(activity) || !['classes', 'deeksha'].includes(kind) || !page || dateFrom === null || dateTo === null ||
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
  if (program) filters.push(`EXISTS (SELECT 1 FROM jsonb_array_elements(programs) p WHERE p->>'id' = ${bind(program)})`)
  if (dateFrom) filters.push(`created_at >= (${bind(dateFrom)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`)
  if (dateTo) filters.push(`created_at < ((${bind(dateTo)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`)
  if (/^#\d+$/.test(search)) filters.push('submission_id = ' + bind(search.slice(1)))
  else if (search) filters.push(`concat_ws(' ', submission_id, full_name, payer_name, attendee_phone, email, phone,
    city, country, programs::text, method, status, payment_verified_by, staff_reference, razorpay_order_id, razorpay_payment_id) ILIKE ${bind('%' + search + '%')}`)

  // Classify the whole transaction once, even when it covers several programs.
  const activePrograms = kind === 'classes'
    ? 'SELECT id::text AS id FROM upcoming_classes WHERE deleted_at IS NULL'
    : 'SELECT id::text AS id FROM deeksha_programs WHERE is_published'
  const { rows: [result] } = await pool.query(`
    WITH records AS (${historySql(kind === 'classes')}),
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
