import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import sharp from 'sharp'
import { config } from './config.js'
import { pool } from './db.js'
import { classesRouter } from './routes/classes.js'
import { localizedValue } from '../../src/i18n/localizedContent.js'

const token = jwt.sign({ role: 'admin' }, config.jwtSecret, {
  issuer: 'brahmam-foundation', audience: 'brahmam-admin',
})

function request(method, translations, { authenticated = true, file } = {}) {
  const url = method === 'GET' ? '/upcoming-classes' : '/admin/upcoming-classes' + (method === 'PUT' ? '/7' : '')
  const body = { translations: JSON.stringify(translations), feeAmount: '999', nonRefundable: 'true' }
  return new Promise((resolve, reject) => {
    const response = {
      statusCode: 200,
      status(code) { this.statusCode = code; return this },
      set() { return this },
      json(payload) { resolve({ status: this.statusCode, ...payload }) },
    }
    classesRouter.handle({ method, url, file, headers: {}, body, cookies: authenticated ? { brahmam_admin: token } : {} }, response, reject)
  })
}

const titles = { en: { title: 'Meditation' }, ta: { title: 'தியானம்' } }
const copy = (en, ta) => ({ en: { ...titles.en, benefits: en }, ta: { ...titles.ta, benefits: ta } })

test('only admins can publish paired, nonempty class benefits within limits', async t => {
  t.mock.method(pool, 'query', () => { throw new Error('Unexpected database call') })
  assert.equal((await request('PUT', titles, { authenticated: false })).status, 401)
  for (const invalid of [
    copy(['Peace'], []), copy(['Peace', 'Focus'], ['அமைதி']), copy([' '], ['அமைதி']),
    copy(['Peace'], 'அமைதி'), copy(['a'.repeat(501)], ['அமைதி']), copy(Array(31).fill('a'), Array(31).fill('b')),
  ]) {
    assert.equal((await request('PUT', invalid)).status, 400)
  }
})

test('publish, localize, edit and clear class benefits without replacing the poster or removing the class', async t => {
  const original = config.uploadDirectory
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'class-benefits-'))
  config.uploadDirectory = directory
  t.after(async () => {
    config.uploadDirectory = original
    await fs.rm(directory, { recursive: true, force: true })
  })
  const file = { path: path.join(directory, 'poster.png'), originalname: 'poster.png' }
  await sharp({ create: { width: 10, height: 10, channels: 3, background: 'white' } }).png().toFile(file.path)
  const row = { id: 7, title: 'Meditation', fee_amount: 999, fee_usd: null, meeting_url: 'private' }
  const other = { id: 8, title: 'Another class', translations: titles }
  const query = async (sql, params) => {
    if (sql.includes('COUNT(*)')) return { rows: [{ count: 1 }] }
    if (sql.includes('INSERT INTO upcoming_classes')) row.file_name = params[6]
    else if (sql.includes('UPDATE upcoming_classes')) {
      assert.equal(params[9], '7')
      assert.equal(params[6], row.file_name)
    } else if (sql.startsWith('SELECT file_name')) return { rows: [row] }
    else if (sql.startsWith('SELECT id, title')) return { rows: [row, other] }
    else return { rows: [] }
    row.translations = JSON.parse(params[1])
    return { rows: [row] }
  }
  t.mock.method(pool, 'query', query)
  t.mock.method(pool, 'connect', async () => ({ query, release() {} }))
  const created = await request('POST', copy([' Peace ', 'Focus'], ['அமைதி', 'கவனம்']), { file })
  assert.equal(created.status, 201)
  assert.deepEqual(created.upcomingClass.translations.en.benefits, ['Peace', 'Focus'])
  const edited = await request('PUT', copy(['Inner peace'], ['மன அமைதி']))
  assert.equal(edited.status, 200)
  const { classes } = await request('GET', null, { authenticated: false })
  assert.deepEqual(localizedValue(classes[0], 'benefits', 'en'), ['Inner peace'])
  assert.deepEqual(localizedValue(classes[0], 'benefits', 'ta'), ['மன அமைதி'])
  assert.equal(classes[0].meetingUrl, undefined)
  assert.deepEqual(classes[1].translations, titles)
  const cleared = await request('PUT', copy([], []))
  assert.deepEqual(cleared.upcomingClass.translations, copy([], []))
  assert.equal(cleared.upcomingClass.image, created.upcomingClass.image)
  assert.equal((await request('PUT', titles)).status, 200)
})
