import assert from 'node:assert/strict'
import { test } from 'node:test'
import { currencyForCountry } from './countryCurrency.js'
import { getCountryOptions } from './data/countries.js'

test('every registration country and its English and Tamil labels use the same local currency', () => {
  for (const language of ['en', 'ta']) {
    for (const { code, label } of getCountryOptions(language)) {
      const currency = currencyForCountry(code)
      if (code === 'AQ') assert.equal(currency, null)
      else assert.match(currency, /^[A-Z]{3}$/, code)
      assert.equal(currencyForCountry(label), currency, label)
    }
  }
})

test('country codes, names and common aliases resolve to the expected currency', () => {
  for (const [value, expected] of Object.entries({
    IN: 'INR', ' இந்தியா ': 'INR', 'us': 'USD', 'U.S.A.': 'USD', 'United States of America': 'USD',
    'United  Kingdom': 'GBP', GBR: 'GBP', UK: 'GBP', FR: 'EUR', BG: 'EUR', 'United Arab Emirates': 'AED',
    'UAE': 'AED', 'MYS': 'MYR', 'Singapore': 'SGD', 'Sri Lanka': 'LKR', 'Japan': 'JPY',
    KWT: 'KWD', 'Mauritius': 'MUR', 'Canada': 'CAD', AU: 'AUD', 'New Zealand': 'NZD',
  })) assert.equal(currencyForCountry(value), expected, value)
})

test('unknown inputs and countries with no local currency do not imply a foreign charge', () => {
  for (const value of ['AQ', 'Antarctica', 'ZZ', 'USD', 'unknown', '', null, undefined, 42, {}, ['IN']]) {
    assert.equal(currencyForCountry(value), null)
  }
})
