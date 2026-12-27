import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { initializeDatabase, pool } from './db.js'
import { paymentHistory } from './paymentHistory.js'

test('payment history rejects invalid filters before querying', async () => {
  for (const query of [{ kind: 'users' }, { kind: 'recordings', source: 'other' }, { activity: 'unknown' }, { sortBy: 'constructor' }, { direction: 'bad' }, { search: 'x'.repeat(121) }]) {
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

  await db.query(`
    INSERT INTO user_accounts (full_name,email,country) VALUES ('Viewer','viewer@example.org','IN');
    INSERT INTO class_recordings (class_id,title,file_name,delete_at) VALUES
      (1,'Day one','one.mp4',now()+interval '1 day'), (1,'Day two','two.mp4',now()-interval '1 day');
    INSERT INTO recording_orders (order_id,user_id,class_id,recording_id,recording_title,amount,currency,payment_id,paid_at)
      VALUES ('order_video',1,1,1,'Day one',19900,'INR','pay_video',now()),
             ('order_unpaid',1,1,2,'Day two',900,'JPY',NULL,NULL);
    INSERT INTO recording_orders (order_id,user_id,class_id,legacy_recording_ids,amount,currency,payment_id,paid_at)
      VALUES ('order_bundle',1,1,ARRAY[1,2],3480,'KWD','pay_bundle',now());
    INSERT INTO staff_accounts (username,password_hash,salt,created_by) VALUES ('teststaff','x','x','admin');
    INSERT INTO staff_receipts (staff_id,kind,item_id,title,customer_name,phone,email,amount,method,reference)
      VALUES (1,'recording',1,'Yoga · Day one','Guest','123','guest@example.org',199,'UPI','receipt_abc'),
             (1,'class',1,'Yoga','Other','456','',300,'CASH',NULL);
    INSERT INTO recording_access_grants (recording_id,user_id,granted_by) VALUES (2,1,'admin');
  `)
  const recordings = extra => paymentHistory({ kind: 'recordings', ...extra }, 1, '', '')
  assert.equal((await recordings({})).total, 4)
  assert.equal(await count('recordings', 'current', { program: '1', status: 'VERIFIED' }), 3)
  const staff = await recordings({ source: 'Staff', search: 'receipt_abc' })
  assert.equal(staff.total, 1)
  assert.equal(staff.items[0].payment_verified_by, 'Staff: teststaff')
  assert.equal(staff.items[0].fee_amount, 199)
  const customer = await recordings({ source: 'Customer', sortBy: 'amount', direction: 'asc' })
  assert.deepEqual(customer.items.map(row => row.fee_amount), [3.48, 199, 900])
  assert.equal(customer.items[0].programs.length, 2)
  assert.equal(customer.items[1].razorpay_payment_id, 'pay_video')
  assert.equal(customer.items[2].status, 'CREATED')
  await db.query('DELETE FROM class_recordings WHERE id = 1')
  assert.equal(await count('recordings', 'completed'), 4)
  assert.equal(await count('recordings', 'completed', { search: 'Day one' }), 2)
})
