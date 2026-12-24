import { useLanguage } from '../../i18n/useLanguage'
import upi from '../../assets/payments/upi.svg'
import googlePay from '../../assets/payments/google-pay.svg'
import phonePe from '../../assets/payments/phonepe.png'
import paytm from '../../assets/payments/paytm.png'
import bhim from '../../assets/payments/bhim.svg'
import visa from '../../assets/payments/visa.svg'
import mastercard from '../../assets/payments/mastercard.svg'
import amex from '../../assets/payments/american-express.svg'
import diners from '../../assets/payments/diners-club.png'
import discover from '../../assets/payments/discover.svg'
import rupay from '../../assets/payments/rupay.svg'
import paypal from '../../assets/payments/paypal.svg'
import razorpay from '../../assets/payments/razorpay.svg'
import './PaymentMethods.css'

const cards = [
  { name: 'Visa', logo: visa },
  { name: 'Mastercard', logo: mastercard },
  { name: 'American Express', logo: amex },
  { name: 'Diners Club', logo: diners },
]
const internationalCards = [...cards, { name: 'Discover', logo: discover }]
const paypalCurrencies = new Set('AUD CAD CZK DKK EUR HKD ILS JPY MXN NZD NOK PHP PLN GBP SGD SEK CHF THB USD'.split(' '))
const paypalMethods = [...internationalCards, { name: 'PayPal', logo: paypal }]
const domesticMethods = [
  { name: 'UPI', logo: upi },
  { name: 'Google Pay', logo: googlePay },
  { name: 'PhonePe', logo: phonePe },
  { name: 'Paytm', logo: paytm },
  { name: 'BHIM', logo: bhim },
  ...cards,
  { name: 'RuPay', logo: rupay },
]

export function PaymentMethods({ currency, compact = false }) {
  const { language } = useLanguage()
  const tamil = language === 'ta'
  const methods = compact ? internationalCards
    : !currency || currency === 'INR' ? domesticMethods
      : paypalCurrencies.has(currency) ? paypalMethods : internationalCards
  const availability = tamil
    ? 'கிடைக்கும் கட்டண முறைகளைப் பணம் செலுத்தும்போது பார்க்கலாம்.'
    : 'Available methods are shown at checkout.'

  return (
    <div className={compact ? 'payment-methods payment-methods--compact' : 'payment-methods'}>
      {!compact && (
        <div className="payment-methods__heading">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <rect x="5" y="10" width="14" height="11" rx="2" />
            <path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" />
          </svg>
          <span>{tamil ? 'பாதுகாப்பான கட்டணம்' : 'Secure checkout with'}</span>
          <img src={razorpay} alt="Razorpay" />
        </div>
      )}
      <div className="payment-methods__logos" data-count={methods.length} role="group"
        aria-label={compact ? availability : tamil ? 'கட்டண முறைகள்' : 'Payment methods'}>
        {methods.map(({ name, logo }) => (
          <span key={name} title={name}><img src={logo} alt={name} /></span>
        ))}
      </div>
      {!compact && <small className="payment-methods__note">{availability}</small>}
    </div>
  )
}
