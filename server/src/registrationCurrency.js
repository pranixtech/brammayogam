import { currencyForCountry } from './countryCurrency.js'
import { registrationAmount } from './registrationAmount.js'

// https://razorpay.com/docs/payments/international-payments/ — ISO codes and checkout exponents.
const supported = new Map()
for (const [digits, codes] of [
  [0, 'BIF CLP DJF GNF ISK JPY KMF KRW PYG RWF UGX VND VUV XAF XOF XPF'],
  [2, `AED ALL AMD AUD AWG AZN BAM BBD BDT BGN BMD BND BOB BRL BSD BTN BWP BZD CAD CHF CNY COP CRC
      CUP CVE CZK DKK DOP DZD EGP ETB EUR FJD GBP GHS GIP GMD GTQ GYD HKD HNL HRK HTG HUF IDR ILS
      INR JMD KES KGS KHR KYD KZT LAK LKR LRD LSL MAD MDL MGA MKD MMK MNT MOP MUR MVR MWK MXN MYR
      MZN NAD NGN NIO NOK NPR NZD PEN PGK PHP PKR PLN QAR RON RSD RUB SAR SCR SEK SGD SLL SOS SVC
      SZL THB TRY TTD TWD TZS UAH USD UYU UZS XCD YER ZAR ZMW`],
  [3, 'BHD IQD JOD KWD OMR TND'],
]) {
  for (const code of codes.split(/\s+/)) supported.set(code, digits)
}
export const currencyDivisors = Object.fromEntries(Array.from(supported, ([code, digits]) => [code, 10 ** digits]))
export const supportsCurrency = code => supported.has(code)
export const feeFromSubunits = (amount, currency) => amount / (currencyDivisors[currency] ?? 100)

const hour = 3600000
const maxAge = 7 * 24 * hour
let rates = new Map()
let nextRefresh = 0
let refreshing

function isRecent(row) {
  const age = Date.now() - Date.parse(row?.date)
  return age >= -24 * hour && age <= maxAge
}

async function refreshRates() {
  try {
    // One INR table for everyone. No registration details are sent to the provider.
    const response = await fetch('https://api.frankfurter.dev/v2/rates?base=INR', {
      signal: AbortSignal.timeout(4500),
    })
    if (!response.ok) throw new Error('Rates endpoint returned ' + response.status)
    const updates = new Map()
    for (const row of await response.json()) {
      if (row?.base === 'INR' && /^[A-Z]{3}$/.test(row.quote) && isRecent(row) &&
          Number.isFinite(row.rate) && row.rate > 0) updates.set(row.quote, row)
    }
    if (!updates.size) throw new Error('No current exchange rates')
    rates = new Map([...rates, ...updates])
    nextRefresh = Date.now() + hour
  } catch (error) {
    // Do not block INR checkout or discard the last usable rate during a temporary outage.
    nextRefresh = Date.now() + 60000
    console.warn('Registration rate refresh failed:', error.message)
  }
}

export async function registrationQuote(country) {
  const currency = currencyForCountry(country)
  if (!currency) return { currency: null }
  if (currency === 'INR') return { currency, rate: 1, digits: 2, supported: true }
  if (Date.now() >= nextRefresh) {
    refreshing ??= refreshRates().finally(() => { refreshing = null })
    await refreshing
  }
  const row = rates.get(currency)
  if (!isRecent(row)) return { currency, rate: null }
  const digits = supported.get(currency) ??
    new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  return { currency, rate: row.rate, date: row.date, digits, supported: supportsCurrency(currency) }
}

// Always derive the charge from the database fees. A client quote can only veto
// an order when the selected country, base fee or converted total has changed.
export async function priceRegistration(fees, country, body, maxPaise = 50_000_000) {
  const paise = fees.map(fee => Math.round(Number(fee) * 100))
  const total = paise.reduce((sum, value) => sum + value, 0)
  if (paise.some(value => !Number.isSafeInteger(value) || value < 100) || !total || total > maxPaise) {
    throw Object.assign(new Error('The registration fee is unavailable. Please contact the administrator.'), { statusCode: 409 })
  }
  const currency = body.currency ?? 'INR'
  const domestic = currency === 'INR'
  const quote = await registrationQuote(domestic ? 'IN' : country)
  const price = registrationAmount(total, quote)
  if (!price?.payable || price.currency !== currency ||
      ((!domestic || body.expectedAmount !== undefined) && price.amount !== body.expectedAmount) ||
      ((!domestic || body.inrPaise !== undefined) && body.inrPaise !== total)) {
    throw Object.assign(new Error('The fee or exchange rate changed. Refresh the page and review the total before paying.'), { statusCode: 409 })
  }
  // Allocate rounding to the running total so a multi-program receipt adds up exactly.
  let previous = 0
  let running = 0
  const itemAmounts = paise.map(value => {
    running += value
    const cumulative = registrationAmount(running, quote).amount
    const portion = (cumulative - previous) / 10 ** quote.digits
    previous = cumulative
    return portion
  })
  return { currency, amountPaise: price.amount, feeAmount: price.feeAmount, itemAmounts }
}
