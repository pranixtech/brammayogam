import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { initializeDatabase, pool } from './db.js'
import { paymentHistory } from './paymentHistory.js'

test('payment history rejects invalid filters before querying', async () => {
  for (const query of [{ kind: 'users' }, { activity: 'unknown' }, { sortBy: 'constructor' }, { direction: 'bad' }, { search: 'x'.repeat(121) }]) {
    await assert.rejects(paymentHistory({ kind: 'classes', ...query }, 1, '', ''), { statusCode: 400 })
  }
  await assert.rejects(paymentHistory({ kind: 'classes' }, 1, '2026-02-03', '2026-01-01'), { statusCode: 400 })
})

const testUrl = process.env.RECORDINGS_TEST_DATABASE_URL
test('history filters include archived classes and multiple Deeksha programs, counting each order once', { skip: !testUrl }, async t => {
  const schema = 'payments_' + randomUUID().replaceAll('-', '')
  const db = new pg.Pool({ connectionString: testUrl, options: '-c search_path=' + schema })
  await db.query('CREATE SCHEMA ' + schema)
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
  })
  t.mock.method(pool, 'query', db.query.bind(db))
  await initializeDatabase()
  await db.query(`
    INSERT INTO upcoming_classes (title, file_name, original_name, file_size, deleted_at)
      VALUES ('Yoga', 'a', 'a', 1, now());
    INSERT INTO class_registrations (full_name,email,phone,country,class_id,class_title,payment_status,payment_method,
      fee_amount,razorpay_order_id,created_at) VALUES
      ('Anu','a@example.org','123','IN',1,'Yoga','VERIFIED','RAZORPAY',999,'order_a','2026-01-01 18:30:00Z');
    INSERT INTO class_registration_payment_orders
      (id, full_name,email,phone,city,country,class_id,class_title,fee_amount,amount_paise,razorpay_order_id,status)
      SELECT gen_random_uuid(),'Anu','a@example.org','123','Chennai','IN',1,'Yoga',999,99900,id,status
      FROM (VALUES ('order_a','VERIFIED'),('order_b','FAILED')) AS o(id,status);
    INSERT INTO deeksha_submissions (full_name,phone,selected_programs,payment_status,fee_amount)
      SELECT 'Sample','456','[{"id":"2","title":"Om"},{"id":3,"title":"Second"}]'::jsonb,'VERIFIED',500
      FROM generate_series(1,21);
  `)
  const classes = await paymentHistory({ kind: 'classes' }, 1, '', '')
  assert.equal(classes.total, 2)
  const filtered = await paymentHistory({ kind: 'classes', search: 'order_a', program: '1', country: 'IN',
    currency: 'INR', method: 'RAZORPAY', status: 'VERIFIED' }, 1, '2026-01-02', '2026-01-02')
  assert.equal(filtered.total, 1)
  assert.equal(filtered.items[0].submission_id, '1')
  const programs = await paymentHistory({ kind: 'deeksha', program: '3', sortBy: 'program' }, 2, '', '')
  assert.equal(programs.total, 21)
  assert.equal(programs.items.length, 1)
  assert.equal(programs.programs.length, 2)

  const count = async (kind, activity, extra = {}) =>
    (await paymentHistory({ kind, activity, ...extra }, 1, '', '')).total
  assert.equal(await count('classes', 'current'), 0)
  assert.equal(await count('classes', 'completed'), 2)
  assert.equal(await count('classes', 'completed', { status: 'FAILED', program: '1' }), 1)
  await db.query('UPDATE upcoming_classes SET deleted_at = NULL WHERE id = 1')
  assert.equal(await count('classes', 'current'), 2)
  assert.equal(await count('classes', 'completed'), 0)
  await db.query('UPDATE deeksha_programs SET is_published = (id = 2)')
  assert.equal(await count('deeksha', 'current'), 21)
  assert.equal(await count('deeksha', 'completed'), 0)
  await db.query('UPDATE deeksha_programs SET is_published = false')
  assert.equal(await count('deeksha', 'completed'), 21)
  assert.equal(await count('deeksha', 'current'), 0)
})
