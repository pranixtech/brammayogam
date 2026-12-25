import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRecordingDeadline, recordingSnapshot } from '../src/utils/recordingAccess.js'

const expiresAt = '2026-12-31T18:30:00.000Z'
const deadline = Date.parse(expiresAt)
const deleteAt = '2027-01-01T18:30:00.000Z'

test('open catalog and player lose free access precisely at Indian midnight', () => {
  const course = { expiresAt, deleteAt, available: true,
    sessions: [{ purchased: false, configured: true }, { purchased: true, configured: true }] }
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
  const paid = { course: { ...course, purchased: true, priceInr: 0 }, recordings: [{ id: 2 }] }
  assert.equal(recordingSnapshot(paid, deadline).recordings.length, 1)
  assert.equal(recordingSnapshot(paid, Date.parse(deleteAt)).unavailable, 'removed')
})
