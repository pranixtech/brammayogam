import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRecordingDeadline, recordingSnapshot } from '../src/utils/recordingAccess.js'

const expiresAt = '2026-12-31T18:30:00.000Z'
const deadline = Date.parse(expiresAt)
const deleteAt = '2027-01-01T18:30:00.000Z'

test('open catalog and player lose free access precisely at Indian midnight', () => {
  const course = { expiresAt, available: true,
    sessions: [{ purchased: false, configured: true, deleteAt }, { purchased: true, configured: true, deleteAt }] }
  const catalog = { classes: [course] }
  assert.equal(nextRecordingDeadline(catalog, deadline - 1), deadline)
  assert.equal(recordingSnapshot(catalog, deadline - 1).classes[0].available, true)
  const [expired] = recordingSnapshot(catalog, deadline).classes
  assert.equal(expired.available, false)
  assert.deepEqual(expired.sessions, course.sessions)
  assert.equal(nextRecordingDeadline(catalog, deadline), Date.parse(deleteAt))
  const free = { course: { ...course, priceInr: 0 }, recordings: [{ id: 1 }] }
  assert.equal(recordingSnapshot(free, deadline).unavailable, 'expired')
  assert.deepEqual(recordingSnapshot(free, deadline).recordings, [])
})

test('each new session needs an active code even for previous buyers, purchased sessions survive expiry', () => {
  const course = { expiresAt, deleteAt, priceInr: 9000 }
  assert.equal(recordingSnapshot({ course }, deadline).unavailable, 'expired')
  const returning = { course: { ...course, returningBuyer: true }, recordings: [] }
  assert.equal(recordingSnapshot(returning, deadline - 1).unavailable, undefined)
  assert.equal(recordingSnapshot(returning, deadline).unavailable, 'expired')
  const paid = { course: { ...course, purchased: true, priceInr: 0 }, recordings: [{ id: 2, deleteAt }] }
  assert.equal(recordingSnapshot(paid, deadline).recordings.length, 1)
  assert.equal(recordingSnapshot(paid, Date.parse(deleteAt)).unavailable, 'removed')
})

test('the nearest individual deadline removes one card and closes its checkout without hiding siblings', () => {
  const first = { recordingId: '1', deleteAt: expiresAt }
  const later = { recordingId: '2', deleteAt }
  const catalog = { classes: [{ sessions: [first, later] }, { sessions: [first] }] }
  assert.equal(nextRecordingDeadline(catalog, deadline - 1), deadline)
  assert.deepEqual(recordingSnapshot(catalog, deadline).classes.map(item => item.sessions), [[later]])
  assert.equal(nextRecordingDeadline(catalog, deadline), Date.parse(deleteAt))
  assert.deepEqual(recordingSnapshot(catalog, Date.parse(deleteAt)).classes, [])
  assert.equal(recordingSnapshot({ course: first, recordings: [] }, deadline).unavailable, 'removed')
})

test('purchases retain receipts and older videos without deadlines stay available', () => {
  const orders = [{ available: true, deleteAt: expiresAt }, { available: true, deleteAt: null }]
  assert.equal(nextRecordingDeadline({ orders }, deadline - 1), deadline)
  assert.deepEqual(recordingSnapshot({ orders }, deadline).orders.map(order => order.available), [false, true])
  const legacy = { course: { purchased: true }, recordings: [{ id: '1', deleteAt: expiresAt }, { id: '2', deleteAt: null }] }
  assert.equal(nextRecordingDeadline(legacy, deadline - 1), deadline)
  assert.deepEqual(recordingSnapshot(legacy, deadline).recordings.map(item => item.id), ['2'])
  assert.equal(nextRecordingDeadline(legacy, deadline), Infinity)
})
