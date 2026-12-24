import { useEffect, useMemo, useRef, useState } from 'react'
import { CITY_OPTIONS, findCityOption } from '../data/cities'
import { getCountryName, getCountryOptions } from '../data/countries'
import { checkDeekshaPayment, confirmDeekshaPayment, createDeekshaPaymentOrder, getDeekshaPrograms } from '../services/deekshaApi'
import { PaymentCurrencyChoice } from '../components/PaymentCurrencyChoice'
import { PaymentMethods } from '../components/payments/PaymentMethods'
import { formatPaymentAmount } from '../utils/paymentAmount'
import { clearPaymentAttempt, readPaymentAttempt, savePaymentAttempt } from '../utils/paymentAttempt'
import { useLanguage } from '../i18n/useLanguage'
import { localizedValue } from '../i18n/localizedContent'
import { getUserDashboard } from '../services/userDashboardApi'

const EMPTY_FORM = {
  fullName: '', email: '', phone: '', city: '', country: '', message: '', consent: false,
}
const PAYMENT_ATTEMPT_KEY = 'brahmam-deeksha-payment-attempt'
const formatFee = (amount) => `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
let razorpayScriptPromise

function loadRazorpayCheckout() {
  if (window.Razorpay) return Promise.resolve()
  if (razorpayScriptPromise) return razorpayScriptPromise
  razorpayScriptPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-razorpay-checkout]')
    if (existing) {
      existing.addEventListener('load', resolve, { once: true })
      existing.addEventListener('error', () => reject(new Error('Unable to load Razorpay Checkout. Check your connection and try again.')), { once: true })
      return
    }
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.async = true
    script.dataset.razorpayCheckout = 'true'
    script.addEventListener('load', resolve, { once: true })
    script.addEventListener('error', () => {
      razorpayScriptPromise = undefined
      reject(new Error('Unable to load Razorpay Checkout. Check your connection and try again.'))
    }, { once: true })
    document.head.append(script)
  })
  return razorpayScriptPromise
}

function openRazorpayCheckout(order) {
  return new Promise((resolve, reject) => {
    let completed = false
    let lastFailure = ''
    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: order.organizationName,
      description: order.description,
      order_id: order.orderId,
      prefill: order.prefill,
      theme: { color: '#dd9934' },
      handler: (payment) => {
        completed = true
        resolve(payment)
      },
      modal: {
        ondismiss: () => {
          if (!completed) reject(new Error(lastFailure || 'Payment was cancelled. Your Deeksha selection has not been submitted.'))
        },
      },
    })
    checkout.on('payment.failed', (event) => {
      lastFailure = event?.error?.description || 'Razorpay could not complete the payment. You can try another card in Checkout.'
    })
    checkout.open()
  })
}

export function DeekshaPage() {
  const { language } = useLanguage()
  const [programs, setPrograms] = useState([])
  const [selectedIds, setSelectedIds] = useState([])
  const [form, setForm] = useState(EMPTY_FORM)
  const [isLoading, setIsLoading] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [paymentStep, setPaymentStep] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [pendingPayment, setPendingPayment] = useState(() => readPaymentAttempt(PAYMENT_ATTEMPT_KEY))
  const [paidProgramIds, setPaidProgramIds] = useState(() => new Set())
  const [status, setStatus] = useState({ type: '', text: '' })
  const contactSectionRef = useRef(null)
  const countryOptions = useMemo(() => getCountryOptions(language), [language])
  const selectedPrograms = useMemo(
    () => programs.filter((program) => selectedIds.includes(String(program.id))),
    [programs, selectedIds],
  )
  const selectedFee = useMemo(
    () => selectedPrograms.reduce((total, program) => total + Number(program.feeAmount || 0), 0),
    [selectedPrograms],
  )
  const usdAvailable = selectedPrograms.length > 0 && selectedPrograms.every((program) => Number(program.feeUsd) > 0)
  const effectiveCurrency = currency === 'USD' && usdAvailable ? 'USD' : 'INR'
  const selectedFeeUsd = usdAvailable ? selectedPrograms.reduce((total, program) => total + Number(program.feeUsd), 0) : null
  const paymentAmount = effectiveCurrency === 'USD' ? selectedFeeUsd : selectedFee

  const checkLastPayment = async () => {
    if (!pendingPayment) return null
    const result = await checkDeekshaPayment({ pendingDeekshaId: pendingPayment.order.pendingDeekshaId })
    if (result.status === 'VERIFIED') {
      clearPaymentAttempt(PAYMENT_ATTEMPT_KEY)
      setPendingPayment(null)
      setPaidProgramIds((current) => new Set([...current, ...pendingPayment.order.programIds.map(String)]))
      setSelectedIds([])
      setStatus({ type: 'success', text: 'Payment verified. Your Deeksha registration is confirmed.' })
    } else {
      setStatus({ type: 'info', text: result.gatewayStatus === 'paid' ? 'Razorpay received the payment. Check again shortly before making another payment.' : 'No completed payment was found. You can continue with the same payment order.' })
    }
    return result
  }

  useEffect(() => {
    const controller = new AbortController()
    getUserDashboard(controller.signal).then(({ user, deekshaSubmissions = [] }) => {
      setPaidProgramIds(new Set(
        deekshaSubmissions
          .filter((submission) => submission.paymentStatus === 'VERIFIED')
          .flatMap((submission) => submission.selectedPrograms || [])
          .map((program) => String(program.id)),
      ))
      setForm((current) => ({
        ...current,
        fullName: user.fullName,
        email: user.email || '',
        phone: user.whatsappNumber || user.phone || '',
        city: current.city || user.city || '',
        country: current.country || user.country || '',
      }))
    }).catch(() => undefined)
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getDeekshaPrograms(controller.signal)
      .then(({ programs: items }) => {
        setPrograms(items)
        setStatus({ type: '', text: '' })
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setStatus({ type: 'error', text: 'Deeksha programs could not be loaded. Please try again.' })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  const updateField = (event) => {
    const { name, type, value, checked } = event.target
    setForm((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }))
  }

  const updateCity = (event) => {
    const city = event.target.value
    const selectedCity = findCityOption(city)
    setForm((current) => ({
      ...current,
      city: selectedCity?.name ?? city,
      country: selectedCity?.countryCode ?? current.country,
    }))
  }

  const continueToPayment = (program) => {
    const value = String(program.id)
    if (paidProgramIds.has(value)) {
      setStatus({ type: 'error', text: 'You have already paid for this Deeksha program.' })
      return
    }
    if (program.feeAmount == null) {
      setStatus({ type: 'error', text: 'The fee for this Deeksha program is not available. Please contact the administrator.' })
      return
    }
    setSelectedIds([value])
    setStatus({ type: '', text: '' })
    window.requestAnimationFrame(() => {
      contactSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!selectedIds.length) {
      setStatus({ type: 'error', text: 'Choose at least one Deeksha program.' })
      document.getElementById('deeksha-programs')?.scrollIntoView({ block: 'start' })
      return
    }
    setIsSubmitting(true)
    setStatus({ type: '', text: '' })
    try {
      setPaymentStep('opening')
      await loadRazorpayCheckout()
      let order
      const selectionKey = [...selectedIds].sort().join(',')
      if (pendingPayment) {
        const result = await checkLastPayment()
        if (result.status === 'VERIFIED' || result.gatewayStatus === 'paid') return
      }
      if (pendingPayment && pendingPayment.selectionKey === selectionKey && pendingPayment.currency === effectiveCurrency) {
        order = pendingPayment.order
      } else {
        order = await createDeekshaPaymentOrder({ ...form, programIds: selectedIds, currency: effectiveCurrency })
        const attempt = { order, selectionKey, currency: effectiveCurrency }
        savePaymentAttempt(PAYMENT_ATTEMPT_KEY, attempt)
        setPendingPayment(attempt)
      }
      const payment = await openRazorpayCheckout({ ...order, description: selectedPrograms.map((program) => localizedValue(program, 'title', language)).join(', ').slice(0, 250) })
      setPaymentStep('verifying')
      await confirmDeekshaPayment({
        pendingDeekshaId: order.pendingDeekshaId,
        razorpayOrderId: payment.razorpay_order_id,
        razorpayPaymentId: payment.razorpay_payment_id,
        razorpaySignature: payment.razorpay_signature,
      })
      clearPaymentAttempt(PAYMENT_ATTEMPT_KEY)
      setPendingPayment(null)
      setPaidProgramIds((current) => new Set([...current, ...selectedIds]))
      setForm((current) => ({ ...EMPTY_FORM, fullName: current.fullName, email: current.email, phone: current.phone, city: current.city, country: current.country }))
      setSelectedIds([])
      setStatus({ type: 'success', text: 'Payment verified. Your Deeksha registration has been confirmed successfully.' })
    } catch (error) {
      setStatus({ type: 'error', text: error.message })
    } finally {
      setPaymentStep('')
      setIsSubmitting(false)
    }
  }

  return (
    <section className="deeksha-page section-padding" aria-labelledby="deeksha-title">
      <header className="deeksha-hero">
        <p className="section-kicker">Sacred paths of transformation</p>
        <h1 id="deeksha-title">Deeksha Programs</h1>
        <p>Transform your inner journey through the sacred path of Deeksha.</p>
        <p>Choose the Deeksha that resonates with your spiritual aspirations and begin your journey under the guidance of the Guru.</p>
      </header>

      {isLoading ? <p className="deeksha-state" role="status">Loading Deeksha programs…</p> : (
        <form className="deeksha-selection" onSubmit={handleSubmit}>
          <section id="deeksha-programs" className="deeksha-programs" aria-labelledby="deeksha-programs-title">
            <div className="deeksha-section-heading">
              <p className="section-kicker">Choose your path</p>
              <h2 id="deeksha-programs-title">Select one or more Deeksha programs</h2>
              <p>{selectedIds.length} selected</p>
            </div>
            <div className="deeksha-program-grid">
              {programs.map((program, index) => {
                const title = localizedValue(program, 'title', language)
                const subtitle = localizedValue(program, 'subtitle', language)
                const description = localizedValue(program, 'description', language)
                const benefits = localizedValue(program, 'benefits', language)
                const isSelected = selectedIds.includes(String(program.id))
                const isPaid = paidProgramIds.has(String(program.id))
                const feeMissing = program.feeAmount == null
                return (
                  <article className={`deeksha-program-card${isSelected ? ' is-selected' : ''}${isPaid ? ' is-paid' : ''}`} key={program.id}>
                    {program.image && (
                      <div className="deeksha-program-card__image">
                        <img src={program.image} alt={title} loading="lazy" />
                      </div>
                    )}
                    <div className="deeksha-program-card__select">
                      <span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
                      <strong>{isPaid ? 'Already paid' : feeMissing ? 'Fee unavailable' : isSelected ? 'Selected' : 'Select Deeksha'}</strong>
                    </div>
                    <h3>{title}</h3>
                    {subtitle && <h4>{subtitle}</h4>}
                    <p className="deeksha-program-card__fee">{program.feeAmount == null ? 'Fee not configured' : `Program fee ${formatFee(program.feeAmount)}`}{program.nonRefundable ? ' · Non-refundable' : ''}</p>
                    {description && <p>{description}</p>}
                    {benefits?.length > 0 && (
                      <details>
                        <summary>Spiritual Benefits &amp; Areas of Focus</summary>
                        <ul>{benefits.map((benefit) => <li key={benefit}>{benefit}</li>)}</ul>
                      </details>
                    )}
                    {!isPaid && !feeMissing && (
                      <div className="deeksha-program-card__actions">
                        <button type="button" onClick={() => continueToPayment(program)}>
                          {isSelected ? 'Continue to pay' : 'Pay'}
                        </button>
                        <PaymentMethods currency={program.feeUsd > 0 ? currency : 'INR'} />
                      </div>
                    )}
                  </article>
                )
              })}
            </div>
          </section>

          <section ref={contactSectionRef} className="deeksha-contact" aria-labelledby="deeksha-contact-title">
            <div className="deeksha-section-heading">
              <p className="section-kicker">Begin your journey</p>
              <h2 id="deeksha-contact-title">Share your details</h2>
              <p>Our team will contact you regarding your selected Deeksha programs.</p>
              {selectedPrograms.length > 0 && <p className="deeksha-contact__total">Total payment: <strong>{formatPaymentAmount(paymentAmount, effectiveCurrency)}</strong></p>}
            </div>
            {selectedPrograms.length > 0 && <PaymentCurrencyChoice currency={effectiveCurrency} onChange={setCurrency} feeInr={selectedFee} feeUsd={selectedFeeUsd} language={language} />}
            <div className="deeksha-contact__fields">
              <label><span>Full name *</span><input name="fullName" value={form.fullName} maxLength="120" required readOnly /></label>
              <label><span>Email address</span><input type="email" name="email" value={form.email} maxLength="254" readOnly /></label>
              <label><span>Phone / WhatsApp *</span><input type="tel" name="phone" value={form.phone} maxLength="30" required readOnly /></label>
              <label>
                <span>City</span>
                <input name="city" value={form.city} list="deeksha-city-options" maxLength="100" onChange={updateCity} />
                <datalist id="deeksha-city-options">
                  {CITY_OPTIONS.map(({ name, countryCode }) => <option value={name} label={getCountryName(countryCode, language)} key={`${countryCode}-${name}`} />)}
                </datalist>
              </label>
              <label>
                <span>Country</span>
                <select name="country" value={form.country} onChange={updateField}>
                  <option value="">Select country</option>
                  {countryOptions.map(({ code, label }) => <option value={code} key={code}>{label}</option>)}
                </select>
              </label>
              <label className="deeksha-contact__message"><span>Message <small>(optional)</small></span><textarea name="message" value={form.message} maxLength="1000" rows="4" onChange={updateField} /></label>
              <label className="deeksha-contact__consent">
                <input type="checkbox" name="consent" checked={form.consent} required onChange={updateField} />
                <span>I agree to be contacted by Brahmam Foundation about my Deeksha selection.</span>
              </label>
            </div>
            {status.text && <p className={`deeksha-status deeksha-status--${status.type}`} role={status.type === 'error' ? 'alert' : 'status'}>{status.text}</p>}
            {pendingPayment && <button className="payment-status-button" type="button" disabled={isSubmitting} onClick={() => { void checkLastPayment().catch((error) => setStatus({ type: 'error', text: error.message })) }}>{language === 'ta' ? 'முந்தைய கட்டண நிலையைச் சரிபார்க்கவும்' : 'Check last payment status'}</button>}
            <button className="deeksha-submit" type="submit" disabled={isSubmitting || !programs.length || !selectedIds.length}>
              {paymentStep === 'opening'
                ? 'Opening secure payment…'
                : paymentStep === 'verifying'
                  ? 'Verifying payment…'
                  : selectedIds.length
                    ? `Pay ${formatPaymentAmount(paymentAmount, effectiveCurrency)} & Submit`
                    : 'Select a Deeksha program'}
            </button>
            {selectedIds.length > 0 && <PaymentMethods currency={effectiveCurrency} />}
          </section>
        </form>
      )}
    </section>
  )
}
