import { useLanguage } from '../../i18n/useLanguage'
import upi from '../../assets/payments/upi.svg'
import googlePay from '../../assets/payments/google-pay.svg'
import phonePe from '../../assets/payments/phonepe.png'
import paytm from '../../assets/payments/paytm.png'
import visa from '../../assets/payments/visa.svg'
import mastercard from '../../assets/payments/mastercard.svg'
import rupay from '../../assets/payments/rupay.svg'
import './PaymentMethods.css'

const internationalCards = [
  { name: 'Visa', logo: visa },
  { name: 'Mastercard', logo: mastercard },
]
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
  const methods = currency === 'USD' ? internationalCards : domesticMethods
  return (
    <div className="payment-methods">
      <div className="payment-methods__heading">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <rect x="5" y="10" width="14" height="11" rx="2" />
          <path d="M8 10V7a4 4 0 1 1 8 0v3M12 14v3" />
        </svg>
        {language === 'ta' ? 'ஏற்கப்படும் கட்டண முறைகள்' : 'Accepted payment methods'}
      </div>
      <div className="payment-methods__logos">
        {methods.map(({ name, logo }) => (
          <span key={name}><img src={logo} alt={name} /></span>
        ))}
      </div>
    </div>
  )
}
