import { useLanguage } from '../../i18n/useLanguage'
import upi from '../../assets/payments/upi.svg'
import googlePay from '../../assets/payments/google-pay.svg'
import phonePe from '../../assets/payments/phonepe.png'
import paytm from '../../assets/payments/paytm.png'
import visa from '../../assets/payments/visa.svg'
import mastercard from '../../assets/payments/mastercard.svg'
import rupay from '../../assets/payments/rupay.svg'
import paypal from '../../assets/payments/paypal.svg'
import razorpay from '../../assets/payments/razorpay.svg'
import './PaymentMethods.css'

const internationalCards = [
  { name: 'Visa', logo: visa },
  { name: 'Mastercard', logo: mastercard },
]
const paypalCurrencies = new Set('AUD CAD CZK DKK EUR HKD ILS JPY MXN NZD NOK PHP PLN GBP SGD SEK CHF THB USD'.split(' '))
const paypalMethods = [...internationalCards, { name: 'PayPal', logo: paypal }]
const domesticMethods = [
  { name: 'UPI', logo: upi },
  { name: 'Google Pay', logo: googlePay },
  { name: 'PhonePe', logo: phonePe },
  { name: 'Paytm', logo: paytm },
  ...internationalCards,
  { name: 'RuPay', logo: rupay },
]

export function PaymentMethods({ currency }) {
  const { language } = useLanguage()
  const showPayPal = paypalCurrencies.has(currency)
  const methods = showPayPal ? paypalMethods : currency && currency !== 'INR' ? internationalCards : domesticMethods
  return (
    <div className="payment-methods">
      <div className="payment-methods__heading">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="5" y="10" width="14" height="11" rx="2" />
          <path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" />
        </svg>
        <span>{language === 'ta' ? 'பாதுகாப்பான கட்டணம்' : 'Secure checkout with'}</span>
        <img src={razorpay} alt="Razorpay" />
      </div>
      <div className="payment-methods__logos" role="group" aria-label={language === 'ta' ? 'கட்டண முறைகள்' : 'Payment methods'}>
        {methods.map(({ name, logo }) => (
          <span key={name}><img src={logo} alt={name} /></span>
        ))}
      </div>
      {showPayPal && (
        <small className="payment-methods__note">
          {language === 'ta' ? 'தகுதியுள்ள பரிவர்த்தனைகளுக்கு மட்டும் PayPal விருப்பம் தோன்றும்.' : 'PayPal appears at checkout when available.'}
        </small>
      )}
    </div>
  )
}
