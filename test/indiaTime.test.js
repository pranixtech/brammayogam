import assert from 'node:assert/strict'
import { env } from 'node:process'
import { test } from 'node:test'
import { formatIndiaDate, formatIndiaTime, indiaTimeInput, parseIndiaTime } from '../src/utils/indiaTime.js'

test('recording deadlines and admin schedules use IST in every viewer time zone', t => {
  const originalZone = env.TZ
  t.after(() => {
    if (originalZone === undefined) delete env.TZ
    else env.TZ = originalZone
  })

  const deadline = '2026-12-25T12:40:00.000Z'
  for (const zone of ['America/Los_Angeles', 'Europe/London', 'Asia/Kolkata', 'Pacific/Auckland']) {
    env.TZ = zone
    assert.match(formatIndiaTime(deadline), /^25\/Dec\/2026, 6:10\s+pm IST$/i, zone)
    assert.match(formatIndiaTime(deadline, 'ta'), /6:10.* IST$/, zone)
    const input = indiaTimeInput(deadline)
    assert.equal(input, '2026-12-25T18:10', zone)
    assert.equal(parseIndiaTime(input).toISOString(), deadline, zone)
  }
})

test('Indian midnight changes the displayed date and maps to the previous UTC day', () => {
  const midnight = '2026-12-31T18:30:00.000Z'
  assert.equal(formatIndiaDate('2026-12-31T18:29:59.000Z'), '31/Dec/2026')
  assert.equal(formatIndiaDate(midnight), '01/Jan/2027')
  assert.match(formatIndiaTime(midnight, 'ta'), /^01\/Jan\/2027.* IST$/)
  assert.equal(indiaTimeInput(midnight), '2027-01-01T00:00')
  assert.equal(parseIndiaTime('2027-01-01T00:00').toISOString(), midnight)
})

test('an absent schedule leaves the field blank without inventing a deadline', () => {
  assert.equal(indiaTimeInput(null), '')
  assert.ok(Number.isNaN(parseIndiaTime('').getTime()))
})

test('calendar dates use three-letter months in both languages', () => {
  assert.equal(formatIndiaDate('2026-09-03', 'ta'), '03/Sep/2026')
  assert.equal(formatIndiaDate('2024-02-29'), '29/Feb/2024')
  assert.equal(formatIndiaDate(null), '—')
  assert.equal(formatIndiaTime('invalid'), '—')
})
