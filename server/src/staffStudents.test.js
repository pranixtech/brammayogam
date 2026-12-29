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
    UPDATE deeksha_programs SET is_published=true, fee_amount=200;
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

  assert.equal(receipt.registrationCode, null)
  await db.query(`
    INSERT INTO user_accounts(full_name,email,phone,country) VALUES ('Member','member@example.com','919123456780','IN');
    UPDATE deeksha_submissions SET user_id=1, full_name='Member' WHERE id=1;`)
  const member = { ...registration, userId: '1', lookup: 'BY0001', reference: 'TEST988' }
  assert.equal((await (await call('staff/registrations', member)).json()).registrationCode, 'BY0001')
  const donation = { donorName: 'Member', phone: '919123456780', email: 'member@example.com',
    amount: 100, paymentMethod: 'UPI', utrNumber: 'TEST1234', consent: true }
  assert.equal((await call('donations', donation, 'user')).status, 201)
  for (const [url, field] of [
    ['staff/students?kind=class&search=by0001', 'students'],
    ['staff/students?kind=deeksha&search=by0001', 'students'],
    ['admin/registrations?search=by0001', 'registrations'],
    ['admin/deeksha-submissions?search=by0001', 'submissions'],
    ['admin/payments?kind=classes&search=by0001', 'items'],
    ['admin/payments?kind=deeksha&search=by0001', 'items'],
    ['admin/donations?search=by0001', 'donations'],
    ['admin/staff/receipts'], ['staff/receipts'],
  ]) {
    const response = await call(url, undefined, url.split('/')[0])
    assert.equal(response.status, 200, url)
    const data = await response.json()
    const rows = field ? data[field] : data
    assert.ok(rows.length > 0, url)
    assert.equal(rows[0].registrationCode, 'BY0001', url)
    if (field) assert.ok(rows.every(row => row.registrationCode === 'BY0001'), url)
  }
  const combo = {
    ...registration, name: 'Combined', phone: '+919123456790', reference: 'BOTH123',
    deeksha: { itemId: programs.deeksha[0].id, ...programs.deeksha[0] },
  }
  const failed = await call('staff/registrations', { ...combo, deeksha: { ...combo.deeksha, selection: 'stale' } })
  assert.equal(failed.status, 409)
  assert.equal((await db.query("SELECT id FROM staff_receipts WHERE reference='BOTH123'")).rowCount, 0)
  const response = await call('staff/registrations', combo)
  assert.equal(response.status, 201)
  const result = await response.json()
  assert.ok(result.deeksha.id && result.id !== result.deeksha.id)
  assert.doesNotMatch(JSON.stringify(result), /amount|fee|reference|method/i)
  const duplicate = await call('staff/registrations', { ...registration, phone: '+919123456791', reference: 'both123' })
  assert.equal(duplicate.status, 409)
  for (const kind of ['classes', 'deeksha']) {
    const history = await (await call('admin/payments?kind=' + kind + '&search=BOTH123', undefined, 'admin')).json()
    assert.equal(history.items.length, 1)
    assert.equal(history.items[0].staff_reference, 'BOTH123')
    assert.equal(history.items[0].full_name, 'Combined')
  }
  const link = 'admin/staff/receipts/' + receipt.id + '/link'
  const detail = { ...combo.deeksha, total: '300', reference: receipt.reference, confirmed: true }
  assert.equal((await call(link, detail)).status, 401)
  assert.equal((await call(link, { ...detail, total: '100' }, 'admin')).status, 400)
  const linked = await call(link, { ...detail, name: 'Ignore me', userId: '1' }, 'admin')
  assert.equal(linked.status, 201)
  assert.equal((await linked.json()).name, 'Offline')
  assert.equal((await call(link, detail, 'admin')).status, 409)
  const find = async reference => (await call('admin/staff/receipts?search=' + reference, undefined, 'admin')).json()
  const pair = await find('TEST987')
  assert.equal(pair.length, 2)
  assert.equal(pair[0].linkedByAdmin, 'tester')
  assert.equal(pair[0].pairedId, pair[1].id)
  assert.equal(Number(pair[1].combinedTotal), 300)
  const reverse = await call('staff/registrations', { ...registration, ...detail, kind: 'deeksha',
    name: 'Reverse', phone: '+919123456792', reference: 'REVERSE1' })
  const reverseId = (await reverse.json()).id
  const addClass = { ...registration, total: '300.00', reference: 'REVERSE1' }
  assert.equal((await call('admin/staff/receipts/' + reverseId + '/link', addClass, 'admin')).status, 201)
  assert.equal((await find('REVERSE1')).length, 2)
  assert.doesNotMatch(await (await call('staff/receipts')).text(), /amount|method|reference|combinedTotal|TEST987/i)
  await t.test('registered accounts and guest contacts are separate, searchable and read-only for staff', async () => {
    await db.query(`
      UPDATE user_accounts SET blocked_reason='admin-private-note', is_blocked=true WHERE id=1;
      INSERT INTO user_accounts (full_name) VALUES ('No activity');
      INSERT INTO class_registrations(full_name,email,phone,country,class_id,payment_status)
        VALUES ('Family member','','+919123456790','IN',1,'VERIFIED');`)
    assert.equal((await fetch(url + 'staff/users')).status, 401)
    assert.equal((await call('admin/users')).status, 401)
    assert.equal((await call('staff/users?type=invalid')).status, 400)
    const get = async (path, role = 'staff') => {
      const result = await call(path, undefined, role)
      assert.equal(result.status, 200)
      assert.match(result.headers.get('cache-control'), /no-store/)
      return result.json()
    }
    const accounts = await get('staff/users?type=registered')
    assert.equal(accounts.total, 2)
    assert.equal(accounts.users.find(u => u.fullName === 'No activity').activities.length, 0)
    const result = await get('staff/users?search=BY0001')
    assert.equal(result.total, 1)
    assert.equal(result.users[0].registrationCode, 'BY0001')
    assert.equal(result.users[0].isBlocked, true)
    assert.doesNotMatch(JSON.stringify(await get('staff/users')), /admin-private-note|blockedReason|feeAmount|amount|password|razorpay|TEST987|REVERSE1/i)
    const adminUsers = await get('admin/users?search=BY0001', 'admin')
    assert.equal(adminUsers.users[0].blockedReason, 'admin-private-note')
    const guests = await get('staff/users?type=guests&search=91%209123456790')
    assert.equal(guests.total, 2)
    const combined = guests.users.find(u => u.fullName === 'Combined')
    assert.equal(combined.guest, true)
    assert.equal(combined.registrationCode, null)
    assert.deepEqual(combined.activities.map(a => a.kind).sort(), ['Class', 'Deeksha'])
    await db.query("INSERT INTO user_accounts (full_name) SELECT 'Page ' || n FROM generate_series(1,26) n")
    const first = await get('admin/users?type=registered', 'admin')
    const second = await get('admin/users?type=registered&page=2', 'admin')
    assert.equal(first.hasMore, true)
    assert.equal(second.hasMore, false)
    assert.equal(new Set([...first.users, ...second.users].map(u => u.id)).size, 28)
  })
})
