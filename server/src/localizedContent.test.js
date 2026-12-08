import assert from 'node:assert/strict'
import { test } from 'node:test'
import jwt from 'jsonwebtoken'
import { cleanTranslations } from './localizedContent.js'
import { editableValue, localizedValue } from '../../src/i18n/localizedContent.js'
import { contentTranslationsRouter } from './routes/contentTranslations.js'
import { pool } from './db.js'
import { config } from './config.js'

test('validates both languages and rejects malformed or one-sided content', () => {
  const fields = { title: { required: true, maxLength: 160 }, description: { maxLength: 500 } }
  const valid = { en: { title: 'Meditation', description: '' }, ta: { title: 'தியானம்', description: '' } }
  assert.deepEqual(cleanTranslations(JSON.stringify(valid), fields), valid)
  for (const value of [null, '{', [], { en: valid.en }, { ...valid, ta: { title: '' } }, { ...valid, en: { ...valid.en, description: 'Only English' } }, { ...valid, en: { title: 'x'.repeat(161) } }]) {
    assert.equal(cleanTranslations(value, fields), null)
  }
})

test('renders translated lists as arrays, supports legacy fallback and keeps missing editor translations blank', () => {
  const item = { title: 'Legacy title', benefits: ['Legacy benefit'], translations: { en: { title: 'English', benefits: ['Peace'] }, ta: { title: 'தமிழ்' } } }
  assert.equal(localizedValue(item, 'title', 'ta'), 'தமிழ்')
  assert.deepEqual(localizedValue(item, 'benefits', 'ta'), ['Peace'])
  assert.deepEqual(localizedValue({ benefits: ['Legacy'] }, 'benefits', 'ta'), ['Legacy'])
  assert.equal(localizedValue({ title: 'Legacy' }, 'title', 'ta'), 'Legacy')
  assert.equal(editableValue({ title: 'Legacy' }, 'title', 'ta'), '')
  assert.equal(editableValue({ title: 'தியானம்' }, 'title', 'en'), '')
})

test('rejects oversized or malformed benefit arrays instead of truncating data', () => {
  const fields = { benefits: { type: 'list', maxItems: 2, maxLength: 5 } }
  assert.equal(cleanTranslations({ en: { benefits: ['Too long'] }, ta: { benefits: ['சரி'] } }, fields), null)
  assert.equal(cleanTranslations({ en: { benefits: ['a', 'b', 'c'] }, ta: { benefits: ['a'] } }, fields), null)
  assert.equal(cleanTranslations({ en: { benefits: 'text' }, ta: { benefits: [] } }, fields), null)
})

test('content editing requires admin authentication and persists only whitelisted fields', async () => {
  const originalQuery = pool.query
  const calls = []
  pool.query = async (sql, params) => { calls.push({ sql, params }); return { rows: [{ id: '1' }] } }
  const token = jwt.sign({ role: 'admin' }, config.jwtSecret, { issuer: 'brahmam-foundation', audience: 'brahmam-admin' })
  const invoke = (resource, body, authenticated = true) => new Promise((resolve, reject) => {
    const response = { statusCode: 200, status(code) { this.statusCode = code; return this }, json(payload) { resolve({ status: this.statusCode, payload }) } }
    contentTranslationsRouter.handle({ method: 'PUT', url: `/admin/content-translations/${resource}/1`, cookies: authenticated ? { brahmam_admin: token } : {}, body }, response, reject)
  })
  const translations = { en: { title: 'Class' }, ta: { title: 'வகுப்பு' } }
  try {
    assert.equal((await invoke('videos', { translations }, false)).status, 401)
    assert.equal((await invoke('__proto__', { translations })).status, 400)
    assert.equal((await invoke('videos', { translations: { en: { title: 'Missing Tamil' } } })).status, 400)
    assert.equal(calls.length, 0)
    assert.equal((await invoke('videos', { translations })).status, 200)
    assert.match(calls[0].sql, /UPDATE youtube_videos SET translations = \$1::jsonb, title = \$2 WHERE id = \$3/)
    assert.deepEqual(calls[0].params, [JSON.stringify(translations), 'Class', '1'])
  } finally { pool.query = originalQuery }
})
