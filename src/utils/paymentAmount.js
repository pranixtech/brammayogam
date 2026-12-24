export function formatPaymentAmount(amount, currency = 'INR') {
  if (amount == null || !Number.isFinite(Number(amount))) return '—'
  const domestic = currency === 'INR'
  return new Intl.NumberFormat(domestic ? 'en-IN' : 'en', {
    style: 'currency',
    currency,
    currencyDisplay: domestic ? 'symbol' : 'code',
    maximumFractionDigits: 2,
  }).format(Number(amount))
}
