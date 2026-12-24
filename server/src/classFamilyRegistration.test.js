import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pool } from './db.js'
import { hasCompletedClassPayment, registrationPaymentFields } from './routes/submissions.js'

const baseBody = {
  fullName: 'Account owner',
  email: 'owner@example.com',
  phone: '+919876543210',
  city: 'Chennai',
  country: 'IN',
  classId: 12,
  currency: 'INR',
  consent: true,
}

test('one account can create distinct paid class attendees', async () => {
  const originalQuery = pool.query
  const calls = []
  pool.query = async (sql, params) => {
    calls.push({ sql, params })
    if (sql.includes('FROM user_accounts')) return { rows: [{ full_name: 'Account owner', email: 'owner@example.com', phone: '919876543210' }] }
    if (sql.includes('FROM upcoming_classes')) return { rows: [{ title: 'Meditation', fee_amount: '1499', fee_usd: '19', non_refundable: true }] }
    return { rows: [] }
  }
  try {
    const requestFor = (attendeeRelation, attendeeName) => ({
      user: { id: '17' },
      body: { ...baseBody, attendeeRelation, attendeeName, attendeePhone: '+919123456789' },
    })
    const father = await registrationPaymentFields(requestFor('FATHER', 'Father Name'))
    const mother = await registrationPaymentFields(requestFor('MOTHER', 'Mother Name'))
    assert.equal(father.userId, '17')
    assert.equal(father.payerName, 'Account owner')
    assert.equal(father.fullName, 'Father Name')
    assert.equal(father.attendeeRelation, 'FATHER')
    assert.equal(father.attendeePhone, '+919123456789')
    assert.equal(father.amountPaise, 149900)
    assert.equal(father.currency, 'INR')
    assert.equal(mother.fullName, 'Mother Name')
    assert.equal(mother.attendeeRelation, 'MOTHER')

    await hasCompletedClassPayment(father)
    await hasCompletedClassPayment(mother)
    const checks = calls.filter(({ sql }) => sql.includes('FROM class_registrations'))
    assert.deepEqual(checks.map(({ params }) => params), [
      [12, '17', 'owner@example.com', '919876543210', 'Father Name', 'FATHER'],
      [12, '17', 'owner@example.com', '919876543210', 'Mother Name', 'MOTHER'],
    ])
    assert.match(checks[0].sql, /user_id = \$2[\s\S]*full_name[\s\S]*attendee_relation = \$6/)
  } finally {
    pool.query = originalQuery
  }
})

test('family registration requires a signed-in account and valid attendee details', async () => {
  const originalQuery = pool.query
  pool.query = async (sql) => {
    if (sql.includes('FROM user_accounts')) return { rows: [{ full_name: 'Account owner', email: 'owner@example.com', phone: '919876543210' }] }
    return { rows: [{ title: 'Meditation', fee_amount: '1499', fee_usd: '19', non_refundable: false }] }
  }
  try {
    await assert.rejects(
      registrationPaymentFields({ body: { ...baseBody, attendeeRelation: 'FATHER', attendeeName: 'Father Name' } }),
      /Sign in to register a family member/,
    )
    await assert.rejects(
      registrationPaymentFields({ user: { id: '17' }, body: { ...baseBody, attendeeRelation: 'MOTHER', attendeeName: '' } }),
      /Complete the required fields/,
    )
    await assert.rejects(
      registrationPaymentFields({ user: { id: '17' }, body: { ...baseBody, attendeeRelation: 'OTHER', attendeeName: 'Relative', attendeePhone: 'bad-number' } }),
      /valid attendee phone number/,
    )
  } finally {
    pool.query = originalQuery
  }
})
