import { useEffect, useState } from 'react'
import { registrationAmount } from '../../../server/src/registrationAmount'
import { request } from '../../services/apiClient'
import { formatPaymentAmount } from '../../utils/paymentAmount'

export function useRegistrationPrice(country, fee) {
  const [result, setResult] = useState(null)
  const [inrCountry, setInrCountry] = useState('')
  const international = Boolean(country && country !== 'IN')
  const quote = international && result?.country === country ? result : null
  const loading = international && !quote

  useEffect(() => {
    if (!international) return
    const controller = new AbortController()
    const { signal } = controller
    request('/api/registration-currency?country=' + encodeURIComponent(country), { signal, cache: 'no-store' })
      .then(data => { if (!signal.aborted) setResult({ ...data, country }) })
      .catch(() => { if (!signal.aborted) setResult({ country, rate: null }) })
    return () => controller.abort()
  }, [country, international])

  const inrPaise = Math.round(Number(fee || 0) * 100)
  const local = registrationAmount(inrPaise, quote)
  const chargeLocal = local?.payable && country !== inrCountry
  const currency = chargeLocal ? local.currency : 'INR'
  const expectedAmount = chargeLocal ? local.amount : inrPaise

  function cardFee(value) {
    const converted = registrationAmount(Math.round(value * 100), quote)
    const inr = formatPaymentAmount(value, 'INR')
    if (!converted?.amount) return inr
    return formatPaymentAmount(converted.feeAmount, converted.currency) + ' · ' + inr
  }

  function cardCurrency(value) {
    const converted = registrationAmount(Math.round(value * 100), quote)
    return converted?.payable && country !== inrCountry ? converted.currency : 'INR'
  }

  function matches(attempt) {
    return attempt?.country === country && attempt.inrPaise === inrPaise &&
      attempt.order.currency === currency && attempt.order.amount === expectedAmount
  }

  return {
    international, loading, local, quote, currency, cardFee, cardCurrency, matches, inrPaise,
    label: formatPaymentAmount(chargeLocal ? local.feeAmount : fee, currency),
    orderFields: { currency, expectedAmount, inrPaise },
    choose: code => setInrCountry(code === 'INR' ? country : ''),
  }
}
