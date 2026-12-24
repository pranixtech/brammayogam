import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nextRecordingDeadline, recordingSnapshot } from '../src/utils/recordingAccess.js'

const expiresAt = '2026-12-31T18:30:00.000Z'
const deadline = Date.parse(expiresAt)
const deleteAt = '2027-01-01T18:30:00.000Z'

test('open catalog and player lose free access precisely at Indian midnight', () => {
  const course = { expiresAt, deleteAt, priceInr: 0, available: true, authorized: true, returningBuyer: true,
    sessions: [{ unlocked: true }, { purchased: true }] }
  const catalog = { classes: [course] }
  assert.equal(nextRecordingDeadline(catalog, deadline - 1), deadline)
  assert.equal(recordingSnapshot(catalog, deadline - 1).classes[0].authorized, true)
  const [expired] = recordingSnapshot(catalog, deadline).classes
  assert.equal(expired.available, false)
  assert.equal(expired.authorized, false)
  assert.equal(expired.sessions[0].unlocked, false)
  assert.equal(expired.sessions[1].purchased, true)
  assert.equal(nextRecordingDeadline(catalog, deadline), Date.parse(deleteAt))
  const free = { course, recordings: [{ id: 1 }] }
  assert.equal(recordingSnapshot(free, deadline).unavailable, 'expired')
  assert.deepEqual(recordingSnapshot(free, deadline).recordings, [])
})

test('expiry blocks first-time checkout but preserves paid access and further same-class purchases', () => {
  const course = { expiresAt, deleteAt, priceInr: 9000 }
  assert.equal(recordingSnapshot({ course }, deadline).unavailable, 'expired')
  const returning = { course: { ...course, returningBuyer: true }, recordings: [] }
  assert.equal(recordingSnapshot(returning, deadline).unavailable, undefined)
  const paid = { course: { ...course, purchased: true, priceInr: 0 }, recordings: [{ id: 2 }] }
  assert.equal(recordingSnapshot(paid, deadline).recordings.length, 1)
  assert.equal(recordingSnapshot(paid, Date.parse(deleteAt)).unavailable, 'removed')
})
