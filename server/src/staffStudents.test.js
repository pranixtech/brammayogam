import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import pg from 'pg'
import jwt from 'jsonwebtoken'
import { config } from './config.js'
import { pool, initializeDatabase } from './db.js'
const testUrl = process.env.REGISTRATION_TEST_DATABASE_URL

test('staff can invite confirmed students across accounts without reading fees', { skip: !testUrl }, async t => {
  const schema = 'test_staff_' + randomUUID().replaceAll('-', '')
  const db = new pg.Pool({ connectionString: testUrl, options: '-c search_path=' + schema })
  await db.query('CREATE SCHEMA ' + schema)
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'staff-test-'))
  t.after(async () => {
    await db.query('DROP SCHEMA ' + schema + ' CASCADE')
    await db.end()
    await fs.rm(directory, { recursive: true, force: true })
  })
  t.mock.method(pool, 'query', db.query.bind(db))
  t.mock.method(pool, 'connect', db.connect.bind(db))
  Object.assign(config, { uploadDirectory: directory, registrationPaymentDirectory: path.join(directory, 'proofs'),
    whatsappCloudAccessToken: 'mock', whatsappCloudPhoneNumberId: '1234567' })
  const { createApp } = await import('./app.js')
  await initializeDatabase()
  await db.query(`
    INSERT INTO staff_accounts(username,password_hash,salt,created_by) VALUES ('tester','unused','unused','admin');
    INSERT INTO upcoming_classes(title,file_name,original_name,file_size,fee_amount) VALUES ('Test','a','a',1,100);
    INSERT INTO class_registrations(full_name,email,phone,country,class_id,payment_status)
      VALUES ('Guest','','919123456789','IN',1,'VERIFIED'),('Other','','919123456788','IN',1,'APPROVED'),
        ('Pending','','919123456787','IN',1,'PENDING');
    UPDATE deeksha_programs SET is_published=true;
    INSERT INTO deeksha_submissions(full_name,phone,selected_programs,payment_status)
      VALUES ('Guest','919123456789','[{"id":"1","feeAmount":200},{"id":"2","feeAmount":200}]','VERIFIED'),
        ('Pending','919123456787','[{"id":"1"}]','PENDING');`)
  const server = (await createApp()).listen(0, '127.0.0.1')
  t.after(() => server.close())
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/api/'
  const headers = role => ({ 'Content-Type': 'application/json', cookie: 'brahmam_' + role + '=' +
    jwt.sign({ id: '1', version: 1, username: 'tester' }, config.jwtSecret,
      { issuer: 'brahmam-foundation', audience: 'brahmam-' + role }) })
  const call = (path, body, role = 'staff') => fetch(url + path, {
    headers: headers(role), method: body ? 'POST' : 'GET', body: JSON.stringify(body),
  })
  assert.equal((await fetch(url + 'staff/students?kind=class')).status, 401)
  const details = { date: '2099-01-01', time: '11:00', link: 'https://meet.google.com/abc-defg-hij' }
  for (const kind of ['class', 'deeksha']) {
    const list = await (await call('staff/students?kind=' + kind)).json()
    assert.equal(list.students.length, 2)
    assert.doesNotMatch(JSON.stringify(list), /fee|amount|payment|pending/i)
    const filters = { kind, classId: '1', search: 'Guest' }
    const preview = await (await call('staff/class-links/preview', { filters, details })).json()
    assert.deepEqual(preview.recipients.map(r => r.name), ['Guest'])
    const payload = { filters, details, fingerprint: preview.fingerprint }
    assert.equal((await call('staff/class-links', payload)).status, 202)
    assert.equal((await call('staff/class-links', payload)).status, 409)
  }
  const single = { registrationId: '2', filters: { kind: 'class', classId: '1' }, details }
  const preview = await (await call('staff/class-links/preview', single)).json()
  assert.deepEqual(preview.recipients.map(r => r.name), ['Other'])
  assert.equal((await call('staff/class-links', { ...single, fingerprint: preview.fingerprint })).status, 202)
  const admin = await (await call('admin/registrations/class-links/preview', single, 'admin')).json()
  assert.equal(admin.recipients[0].reason, 'In progress')
  const programs = await (await call('staff/programs')).json()
  assert.doesNotMatch(JSON.stringify(programs), /amount|fee/i)
  const registration = { ...programs.class[0], kind: 'class', itemId: '1', method: 'UPI', reference: 'TEST987',
    name: 'Offline', country: 'IN', city: 'Chennai', phone: '+919123456786', confirmed: true }
  assert.equal((await call('staff/registrations', registration)).status, 201)
  assert.doesNotMatch(await (await call('staff/receipts')).text(), /amount|method|reference|TEST987/i)
  const [receipt] = await (await call('admin/staff/receipts', undefined, 'admin')).json()
  assert.equal(Number(receipt.amount), 100)
  assert.equal(receipt.reference, 'TEST987')
})
