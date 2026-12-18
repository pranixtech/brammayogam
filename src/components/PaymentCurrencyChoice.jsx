import { formatPaymentAmount } from '../utils/paymentAmount'

export function PaymentCurrencyChoice({ currency, onChange, feeInr, feeUsd, language }) {
  const tamil = language === 'ta'
  const usdAvailable = feeUsd != null && Number(feeUsd) > 0
  return (
    <div className="payment-currency-choice">
      <p className="payment-currency-choice__heading">{tamil ? 'கட்டண நாணயம்' : 'Payment currency'}</p>
      <div className="payment-currency-choice__options" role="radiogroup" aria-label={tamil ? 'கட்டண நாணயம்' : 'Payment currency'}>
        <label><input type="radio" name="paymentCurrency" value="INR" checked={currency === 'INR'} onChange={() => onChange('INR')} /><span>INR · {formatPaymentAmount(feeInr, 'INR')}</span></label>
        {usdAvailable && <label><input type="radio" name="paymentCurrency" value="USD" checked={currency === 'USD'} onChange={() => onChange('USD')} /><span>USD · {formatPaymentAmount(feeUsd, 'USD')}</span></label>}
      </div>
      <p className="payment-currency-choice__note">
        {currency === 'USD'
          ? tamil ? 'Razorpay மூலம் காட்டப்பட்ட USD தொகை வசூலிக்கப்படும். கிடைக்கும் கட்டண முறைகள் உங்கள் நாட்டைப் பொறுத்து மாறலாம்.' : 'Razorpay will charge the USD amount shown. Available payment methods depend on your country and account.'
          : tamil ? 'Razorpay மூலம் INR தொகை வசூலிக்கப்படும். வெளிநாட்டு அட்டைக்கு உங்கள் வங்கி மாற்று விகிதம் மற்றும் கட்டணம் விதிக்கலாம்.' : 'Razorpay will charge INR. Your card issuer may convert it to your currency and apply its own rate or fees.'}
      </p>
      {!usdAvailable && <p className="payment-currency-choice__note">{tamil ? 'இந்தத் தேர்வுக்கு USD கட்டணம் இன்னும் அமைக்கப்படவில்லை.' : 'USD pricing is not yet available for this selection.'}</p>}
    </div>
  )
}
