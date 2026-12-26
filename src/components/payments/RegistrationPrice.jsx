import { formatIndiaDate } from '../../utils/indiaTime'
import { useLanguage } from '../../i18n/useLanguage'
import { formatPaymentAmount } from '../../utils/paymentAmount'
import './RegistrationPrice.css'

export function RegistrationPrice({ price, disabled, showTerms = true }) {
  const { language, t } = useLanguage()
  const ta = language === 'ta'
  const { international, loading, local, currency, inrPaise, quote, choose } = price
  const inr = formatPaymentAmount(inrPaise / 100, 'INR')
  const localLabel = local?.amount ? formatPaymentAmount(local.feeAmount, local.currency) : ''
  const heading = t('forms.totalPayment')
  return (
    <div className="registration-price" aria-live="polite">
      <div className="registration-price__heading">
        <strong>{heading}</strong>
        {showTerms && <a href="/terms-and-conditions#legal-section-5" target="_blank" rel="noopener noreferrer">
          {t('forms.paymentTerms')}
        </a>}
      </div>
      {local?.payable ? (
        <div className="registration-price__options" role="radiogroup" aria-label={ta ? 'கட்டண நாணயம்' : 'Payment currency'}>
          {[[local.currency, localLabel], ['INR', inr]].map(([code, amount]) => (
            <label key={code}>
              <input type="radio" name="paymentCurrency" value={code} checked={currency === code}
                onChange={() => choose(code)} disabled={disabled} />
              {amount}
            </label>
          ))}
        </div>
      ) : <strong className="registration-price__total">{inr}{localLabel && ' · ≈ ' + localLabel}</strong>}
      {loading ? <small>{ta ? 'மாற்று விகிதம் பெறப்படுகிறது…' : 'Getting the local price…'}</small>
        : international && !local?.payable
          ? <small>{ta ? 'இந்தத் தொகையை உள்ளூர் நாணயத்தில் செலுத்த இயலாது. இந்திய ரூபாயில் செலுத்தலாம்.' : 'Local currency checkout is unavailable for this fee. You can pay in INR.'}</small>
          : null}
      {localLabel && <small>{ta ? 'மாற்று விகிதம்' : 'Exchange rate'} · ₹1 = {quote.rate} {local.currency} · {formatIndiaDate(quote.date)}</small>}
    </div>
  )
}
