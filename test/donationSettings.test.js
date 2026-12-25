import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasDonationBankDetails } from '../src/services/donationsApi.js'

const configured = {
  accountName: 'Example Foundation',
  bankName: 'Example Bank',
  branch: 'Example Branch',
  accountNumber: '123456789012',
  ifsc: 'TEST0000001',
}

test('donations offer bank transfer only with complete bank details', () => {
  assert.equal(hasDonationBankDetails(null), false)
  assert.equal(hasDonationBankDetails(configured), true)
  for (const field of Object.keys(configured)) {
    assert.equal(hasDonationBankDetails({ ...configured, [field]: ' ' }), false, field)
  }
})

test('each seeded placeholder keeps bank transfer hidden during setup', () => {
  const examples = {
    bankName: 'YOUR BANK',
    branch: 'YOUR BRANCH',
    accountNumber: '000000000000',
    ifsc: 'ABCD0123456',
  }
  for (const [field, value] of Object.entries(examples)) {
    assert.equal(hasDonationBankDetails({ ...configured, [field]: value }), false, field)
  }
})
