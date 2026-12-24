import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { CITY_OPTIONS, findCityOption } from '../data/cities'
import { getCountryName, getCountryOptions } from '../data/countries'
import { checkRegistrationPayment, confirmRegistrationPayment, createRegistrationPaymentOrder } from '../services/submissionsApi'
import { PaymentCurrencyChoice } from '../components/PaymentCurrencyChoice'
import { PaymentMethods } from '../components/payments/PaymentMethods'
import { ClassBenefit } from '../components/ClassBenefit'
import { formatPaymentAmount } from '../utils/paymentAmount'
import { clearPaymentAttempt, readPaymentAttempt, savePaymentAttempt } from '../utils/paymentAttempt'
import { getUpcomingClasses, subscribeToUpcomingClasses } from '../services/classesApi'
import { useLanguage } from '../i18n/useLanguage'
import { localizedValue } from '../i18n/localizedContent'
import { getUserDashboard } from '../services/userDashboardApi'

const EMPTY_FORM = { fullName: '', email: '', phone: '', attendeeRelation: 'SELF', attendeeName: '', attendeePhone: '', city: '', country: '', message: '', classId: '', consent: false }
const PAYMENT_ATTEMPT_KEY = 'brahmam-class-payment-attempt'
const formatClassFee = (amount) => `₹${amount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`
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

function openRazorpayCheckout(order, description) {
  return new Promise((resolve, reject) => {
    let completed = false
    let lastFailure = ''
    const checkout = new window.Razorpay({
      key: order.keyId,
      amount: order.amount,
      currency: order.currency,
      name: order.organizationName,
      description,
      order_id: order.orderId,
      prefill: order.prefill,
      theme: { color: '#dd9934' },
      handler: (payment) => {
        completed = true
        resolve(payment)
      },
      modal: {
        ondismiss: () => {
          if (!completed) reject(new Error(lastFailure || 'Payment was cancelled. Your registration has not been submitted.'))
        },
      },
    })
    checkout.on('payment.failed', (event) => {
      lastFailure = event?.error?.description || 'Razorpay could not complete the payment. You can try another card in Checkout.'
    })
    checkout.open()
  })
}

function ClassBenefits({ item, preview = false }) {
  const { t, language } = useLanguage()
  const benefits = localizedValue(item, 'benefits', language)
  if (!Array.isArray(benefits) || !benefits.length) return null
  const visible = preview ? benefits : benefits.slice(0, 3)
  return (
    <div className="class-benefits" lang={language}>
      <strong>{t('forms.classBenefits')}</strong>
      <ul>{visible.map((value, index) => <li key={index}><ClassBenefit value={value} /></li>)}</ul>
      {benefits.length > visible.length && (
        <details>
          <summary>{t('forms.moreBenefits')} (+{benefits.length - visible.length})</summary>
          <ul>{benefits.slice(visible.length).map((value, index) => <li key={index}><ClassBenefit value={value} /></li>)}</ul>
        </details>
      )}
    </div>
  )
}

export function RegistrationPage() {
  const { language, t } = useLanguage()
  const [searchParams] = useSearchParams()
  const requestedClassId = searchParams.get('classId')
  const [form, setForm] = useState(EMPTY_FORM)
  const [accountFullName, setAccountFullName] = useState('')
  const [accountPhone, setAccountPhone] = useState('')
  const [accountEmail, setAccountEmail] = useState('')
  const [status, setStatus] = useState({ type: '', text: '' })
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [classes, setClasses] = useState([])
  const [classesError, setClassesError] = useState('')
  const [showSuccess, setShowSuccess] = useState(false)
  const [successAttendeeName, setSuccessAttendeeName] = useState('')
  const [paymentStep, setPaymentStep] = useState('')
  const [currency, setCurrency] = useState('INR')
  const [pendingPayment, setPendingPayment] = useState(() => readPaymentAttempt(PAYMENT_ATTEMPT_KEY))
  const [previewClassId, setPreviewClassId] = useState(null)
  const previewClass = classes.find(item => item.id === previewClassId)
  const [paidClassIds, setPaidClassIds] = useState(() => new Set())
  const [accountResolved, setAccountResolved] = useState(false)
  const [isFormHighlighted, setIsFormHighlighted] = useState(false)
  const registrationFormRef = useRef(null)
  const entrySelectionApplied = useRef(false)
  const countryOptions = useMemo(() => getCountryOptions(language), [language])
  const selectedClass = classes.find((item) => item.id === form.classId)
  const effectiveCurrency = currency === 'USD' && selectedClass?.feeUsd ? 'USD' : 'INR'
  const selectedFee = effectiveCurrency === 'USD' ? selectedClass?.feeUsd : selectedClass?.feeAmount

  const checkLastPayment = async () => {
    if (!pendingPayment) return null
    const result = await checkRegistrationPayment({ pendingRegistrationId: pendingPayment.order.pendingRegistrationId, email: pendingPayment.email })
    if (result.status === 'VERIFIED') {
      clearPaymentAttempt(PAYMENT_ATTEMPT_KEY)
      setPendingPayment(null)
      if ((pendingPayment.attendeeRelation || 'SELF') === 'SELF') {
        setPaidClassIds((current) => new Set([...current, String(pendingPayment.classId)]))
      }
      setSuccessAttendeeName(pendingPayment.attendeeName || form.fullName)
      setForm((current) => ({ ...EMPTY_FORM, fullName: accountFullName || current.fullName, email: accountEmail || current.email, phone: accountPhone || current.phone, city: current.city, country: current.country }))
      setShowSuccess(true)
    } else {
      setStatus({ type: 'info', text: result.gatewayStatus === 'paid' ? 'Razorpay received the payment. Please check again shortly before making another payment.' : 'No completed payment was found. You can continue with the same payment order.' })
    }
    return result
  }

  useEffect(() => {
    const controller = new AbortController()
    getUserDashboard(controller.signal)
      .then(({ user, classRegistrations = [] }) => {
        setAccountFullName(user.fullName || '')
        setAccountPhone(user.whatsappNumber || user.phone || '')
        setAccountEmail(user.email || '')
        setPaidClassIds(new Set(
          classRegistrations
            .filter((item) => ['VERIFIED', 'APPROVED'].includes(item.paymentStatus) && item.classId && item.attendeeRelation === 'SELF')
            .map((item) => String(item.classId)),
        ))
        setForm((current) => ({
          ...current,
          fullName: user.fullName,
          email: user.email || '',
          phone: user.whatsappNumber || user.phone || '',
          city: current.city || user.city || '',
          country: current.country || user.country || '',
        }))
      })
      .catch(() => undefined)
      .finally(() => {
        if (!controller.signal.aborted) setAccountResolved(true)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    let controller
    const loadClasses = () => {
      controller?.abort()
      controller = new AbortController()
      getUpcomingClasses(controller.signal)
        .then((payload) => {
          setClasses(payload.classes)
          setForm((current) => {
            const selectedClassStillExists = payload.classes.some((item) => item.id === current.classId)
            if (selectedClassStillExists || payload.classes.length === 0) return current
            return { ...current, classId: '' }
          })
          setClassesError('')
        })
        .catch((error) => {
          if (error.name !== 'AbortError') setClassesError(t('forms.classesError'))
        })
    }
    loadClasses()
    const unsubscribe = subscribeToUpcomingClasses(loadClasses)
    return () => {
      controller?.abort()
      unsubscribe()
    }
  }, [t])

  useEffect(() => {
    if (!previewClass) return undefined
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setPreviewClassId(null)
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [previewClass])

  useEffect(() => {
    if (!isFormHighlighted) return undefined
    const timeout = window.setTimeout(() => setIsFormHighlighted(false), 1800)
    return () => window.clearTimeout(timeout)
  }, [isFormHighlighted])

  useEffect(() => {
    if (entrySelectionApplied.current || !accountResolved || !requestedClassId || !classes.length) return
    const requestedClass = classes.find((item) => String(item.id) === String(requestedClassId))
    if (!requestedClass) return
    const frame = window.requestAnimationFrame(() => {
      if (entrySelectionApplied.current) return
      entrySelectionApplied.current = true
      if (form.attendeeRelation === 'SELF' && paidClassIds.has(String(requestedClass.id))) {
        setStatus({ type: 'error', text: t('forms.alreadyPaidClassError') })
        return
      }
      setForm((current) => ({ ...current, classId: requestedClass.id }))
      setIsFormHighlighted(true)
      registrationFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      registrationFormRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(frame)
  }, [accountResolved, classes, form.attendeeRelation, paidClassIds, requestedClassId, t])

  const selectClass = (classId) => {
    if (form.attendeeRelation === 'SELF' && paidClassIds.has(String(classId))) {
      setStatus({ type: 'error', text: t('forms.alreadyPaidClassError') })
      return
    }
    setForm((current) => ({ ...current, classId }))
    setStatus({ type: '', text: '' })
    setIsFormHighlighted(false)
    window.requestAnimationFrame(() => {
      setIsFormHighlighted(true)
      registrationFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      registrationFormRef.current?.focus({ preventScroll: true })
    })
  }

  const updateField = (event) => {
    const { name, type, value, checked } = event.target
    setForm((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }))
  }

  const updateAttendeeRelation = (event) => {
    const attendeeRelation = event.target.value
    setForm((current) => ({
      ...current,
      attendeeRelation,
      classId: attendeeRelation === 'SELF' && paidClassIds.has(String(current.classId)) ? '' : current.classId,
    }))
    setStatus({ type: '', text: '' })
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

  const handleSubmit = async (event) => {
    event.preventDefault()
    setIsSubmitting(true)
    setStatus({ type: '', text: '' })

    if (classes.length > 0 && !form.classId) {
      setStatus({ type: 'error', text: t('forms.chooseClassError') })
      setIsSubmitting(false)
      return
    }

    if (!selectedFee) {
      setStatus({ type: 'error', text: t('forms.classFeeMissing') })
      setIsSubmitting(false)
      return
    }

    try {
      setPaymentStep('opening')
      await loadRazorpayCheckout()
      let order
      if (pendingPayment) {
        const result = await checkLastPayment()
        if (result.status === 'VERIFIED' || result.gatewayStatus === 'paid') return
      }
      if (pendingPayment && String(pendingPayment.classId) === String(form.classId) && pendingPayment.currency === effectiveCurrency && pendingPayment.email === form.email.trim().toLowerCase() && (pendingPayment.attendeeRelation || 'SELF') === form.attendeeRelation && (pendingPayment.attendeeName || form.fullName) === (form.attendeeRelation === 'SELF' ? form.fullName : form.attendeeName.trim())) {
        order = pendingPayment.order
      } else {
        order = await createRegistrationPaymentOrder({ ...form, currency: effectiveCurrency })
        const attempt = { order, classId: form.classId, currency: effectiveCurrency, email: form.email.trim().toLowerCase(), attendeeRelation: form.attendeeRelation, attendeeName: form.attendeeRelation === 'SELF' ? form.fullName : form.attendeeName.trim() }
        savePaymentAttempt(PAYMENT_ATTEMPT_KEY, attempt)
        setPendingPayment(attempt)
      }
      const payment = await openRazorpayCheckout(order, localizedValue(selectedClass, 'title', language) || order.classTitle)
      setPaymentStep('verifying')
      await confirmRegistrationPayment({
        pendingRegistrationId: order.pendingRegistrationId,
        razorpayOrderId: payment.razorpay_order_id,
        razorpayPaymentId: payment.razorpay_payment_id,
        razorpaySignature: payment.razorpay_signature,
      })
      clearPaymentAttempt(PAYMENT_ATTEMPT_KEY)
      setPendingPayment(null)
      if (form.attendeeRelation === 'SELF') setPaidClassIds((current) => new Set([...current, String(form.classId)]))
      setSuccessAttendeeName(form.attendeeRelation === 'SELF' ? form.fullName : form.attendeeName.trim())
      setForm((current) => ({ ...EMPTY_FORM, fullName: current.fullName, email: current.email, phone: current.phone, city: current.city, country: current.country }))
      setShowSuccess(true)
    } catch (error) {
      setStatus({ type: 'error', text: error.message })
    } finally {
      setPaymentStep('')
      setIsSubmitting(false)
    }
  }

  return (
    <section className="submission-page section-padding" aria-labelledby="registration-title">
      <div className="submission-page__layout">
        <div className="submission-page__intro">
          <p className="section-kicker">{t('forms.registrationKicker')}</p>
          <h1 id="registration-title">{t('forms.registrationTitle')}</h1>
          <p>{t('forms.registrationIntro')}</p>
          <span className="submission-page__motif" aria-hidden="true">✦</span>
        </div>

        <div className="submission-page__form-column">
          <section className="class-selector" aria-labelledby="class-selector-title">
            <div className="class-selector__heading">
              <p className="section-kicker">{t('forms.upcomingClasses')}</p>
              <h2 id="class-selector-title">{t('forms.selectClass')}</h2>
              <p>{t('forms.swipeClasses')}</p>
            </div>
            {accountFullName && (
              <div className="class-selector__attendee-choice">
                <label htmlFor="class-attendee-relation">{t('forms.whoAttends')}</label>
                <select id="class-attendee-relation" value={form.attendeeRelation} onChange={updateAttendeeRelation}>
                  {['SELF', 'FATHER', 'MOTHER', 'SPOUSE', 'CHILD', 'OTHER'].map((relation) => <option value={relation} key={relation}>{t(`forms.attendee${relation}`)}</option>)}
                </select>
                <small>{t('forms.familyPaymentNote')}</small>
              </div>
            )}
            {classesError ? <p className="class-selector__state" role="alert">{classesError}</p> : classes.length ? (
              <div className="class-selector__track" role="list" aria-label={t('forms.selectClass')}>
                {classes.map((item) => (
                  <article
                    className={`class-selector__card${form.classId === item.id ? ' is-selected' : ''}${form.attendeeRelation === 'SELF' && paidClassIds.has(String(item.id)) ? ' is-registered' : ''}`}
                    role="listitem"
                    key={item.id}
                  >
                    <button className="class-selector__media" type="button" aria-label={`${t('forms.previewClass')}: ${localizedValue(item, 'title', language)}`} onClick={() => setPreviewClassId(item.id)}>
                      <img src={item.image} alt={localizedValue(item, 'title', language)} loading="lazy" />
                      <span className="class-selector__preview-label"><span aria-hidden="true">↗</span>{t('forms.previewClass')}</span>
                    </button>
                    <div className="class-selector__details">
                      <h3>{localizedValue(item, 'title', language)}</h3>
                      <ClassBenefits item={item} />
                      {item.feeAmount != null && (
                        <div className="class-selector__fee">
                          <span>{t('forms.classFee')} <strong>{formatClassFee(item.feeAmount)}</strong></span>
                          {item.nonRefundable && <small>{t('forms.nonRefundable')}</small>}
                        </div>
                      )}
                      <button
                        className="class-selector__select"
                        type="button"
                        aria-pressed={form.classId === item.id}
                        disabled={form.attendeeRelation === 'SELF' && paidClassIds.has(String(item.id))}
                        onClick={() => selectClass(item.id)}
                      >
                        {form.attendeeRelation === 'SELF' && paidClassIds.has(String(item.id))
                          ? t('forms.alreadyRegistered')
                          : form.classId === item.id
                            ? t('forms.selectedClass')
                            : t('forms.selectThisClass')}
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            ) : <p className="class-selector__state">{t('forms.classesEmpty')}</p>}
          </section>

          <div
            className={`submission-page__card registration-form-target${isFormHighlighted ? ' is-highlighted' : ''}`}
            ref={registrationFormRef}
            tabIndex="-1"
          >
            <h2>{t('forms.registrationForm')}</h2>
            <p>{t('forms.required')}</p>
            <p className="submission-page__payment-note">{t('forms.razorpayPaymentNote')}</p>
            <form className="submission-form" onSubmit={handleSubmit}>
            {form.attendeeRelation !== 'SELF' && (
              <>
                <label className="submission-form__full"><span>{t('forms.attendeeName')}</span><input name="attendeeName" value={form.attendeeName} maxLength="120" autoComplete="off" required onChange={updateField} /></label>
                <label className="submission-form__full"><span>{t('forms.attendeePhone')}</span><input name="attendeePhone" type="tel" value={form.attendeePhone} maxLength="30" autoComplete="off" onChange={updateField} /></label>
              </>
            )}
            {selectedClass?.feeAmount != null && <div className="submission-form__full"><PaymentCurrencyChoice currency={effectiveCurrency} onChange={setCurrency} feeInr={selectedClass.feeAmount} feeUsd={selectedClass.feeUsd} language={language} /></div>}
            {selectedClass?.feeAmount != null && (
              <div className="submission-form__fee-note submission-form__full">
                <span>{t('forms.classFee')}: <strong>{formatPaymentAmount(selectedFee, effectiveCurrency)}</strong></span>
                {selectedClass.nonRefundable && <span>{t('forms.nonRefundable')}</span>}
              </div>
            )}
            <label>
              <span>{form.attendeeRelation === 'SELF' ? t('forms.fullName') : t('forms.payerName')}</span>
              <input name="fullName" value={form.fullName} maxLength="120" autoComplete="name" required readOnly={Boolean(accountFullName)} onChange={updateField} />
            </label>
            <label>
              <span>{t('forms.email')} *</span>
              <input name="email" type="email" value={form.email} maxLength="254" autoComplete="email" required readOnly={Boolean(accountEmail)} onChange={updateField} />
            </label>
            <label>
              <span>{t('forms.phone')}</span>
              <input name="phone" type="tel" value={form.phone} maxLength="30" autoComplete="tel" required readOnly={Boolean(accountPhone)} onChange={updateField} />
            </label>
            <label>
              <span>{t('forms.city')}</span>
              <input
                name="city"
                value={form.city}
                list="registration-city-options"
                maxLength="80"
                autoComplete="address-level2"
                placeholder={t('forms.selectCity')}
                required
                onChange={updateCity}
              />
              <datalist id="registration-city-options">
                {CITY_OPTIONS.map(({ name, countryCode }) => (
                  <option value={name} label={getCountryName(countryCode, language)} key={`${countryCode}-${name}`} />
                ))}
              </datalist>
            </label>
            <label>
              <span>{t('forms.country')}</span>
              <select name="country" value={form.country} autoComplete="country" required onChange={updateField}>
                <option value="">{t('forms.selectCountry')}</option>
                {countryOptions.map(({ code, label }) => <option value={code} key={code}>{label}</option>)}
              </select>
            </label>
            <label className="submission-form__full">
              <span>{t('forms.joiningPurpose')}</span>
              <textarea name="message" value={form.message} maxLength="100" rows="3" onChange={updateField} />
            </label>
            <label className="submission-form__consent submission-form__full">
              <input name="consent" type="checkbox" checked={form.consent} required onChange={updateField} />
              <span>{t('forms.consent')}</span>
            </label>
            {status.text && <p className={`submission-status submission-status--${status.type} submission-form__full`} role={status.type === 'error' ? 'alert' : 'status'}>{status.text}</p>}
            {pendingPayment && <button className="payment-status-button submission-form__full" type="button" disabled={isSubmitting} onClick={() => { void checkLastPayment().catch((error) => setStatus({ type: 'error', text: error.message })) }}>{language === 'ta' ? 'முந்தைய கட்டண நிலையைச் சரிபார்க்கவும்' : 'Check last payment status'}</button>}
            <button className="submission-form__submit submission-form__full" type="submit" disabled={isSubmitting}>
              {paymentStep === 'opening'
                ? t('forms.openingRazorpay')
                : paymentStep === 'verifying'
                  ? t('forms.verifyingPayment')
                  : selectedFee
                    ? `${t('forms.payAndRegister')} ${formatPaymentAmount(selectedFee, effectiveCurrency)}`
                    : t('forms.payAndRegister')}
            </button>
            <PaymentMethods currency={effectiveCurrency} />
            </form>
          </div>
        </div>
      </div>

      {showSuccess && (
        <div className="registration-success" role="dialog" aria-modal="true" aria-labelledby="registration-success-title">
          <div className="registration-success__card">
            <span aria-hidden="true">✓</span>
            <h2 id="registration-success-title">{t('forms.thankYou')}</h2>
            <p>{t('forms.razorpaySuccess')}</p>
            {successAttendeeName && <p>{t('forms.attendeeNameShort')}: <strong>{successAttendeeName}</strong></p>}
            <button type="button" onClick={() => setShowSuccess(false)}>{t('forms.close')}</button>
          </div>
        </div>
      )}

      {previewClass && (
        <div
          className="class-preview-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="class-preview-title"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setPreviewClassId(null)
          }}
        >
          <div className="class-preview-modal__card">
            <button className="class-preview-modal__close" type="button" aria-label={t('forms.closePreview')} onClick={() => setPreviewClassId(null)}>×</button>
            <div className="class-preview-modal__media">
              <img src={previewClass.image} alt={localizedValue(previewClass, 'title', language)} />
            </div>
            <div className="class-preview-modal__footer">
              <div>
                <p>{t('forms.classPreview')}</p>
                <h2 id="class-preview-title">{localizedValue(previewClass, 'title', language)}</h2>
                <ClassBenefits item={previewClass} preview />
                {previewClass.feeAmount != null && (
                  <p className="class-preview-modal__fee">
                    {t('forms.classFee')}: {formatClassFee(previewClass.feeAmount)}
                    {previewClass.nonRefundable && ` · ${t('forms.nonRefundable')}`}
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={form.attendeeRelation === 'SELF' && paidClassIds.has(String(previewClass.id))}
                onClick={() => {
                  selectClass(previewClass.id)
                  setPreviewClassId(null)
                }}
              >
                {form.attendeeRelation === 'SELF' && paidClassIds.has(String(previewClass.id))
                  ? t('forms.alreadyRegistered')
                  : form.classId === previewClass.id
                    ? t('forms.selectedClass')
                    : t('forms.selectThisClass')}
              </button>
            </div>
          </div>
        </div>
      )}


    </section>
  )
}
