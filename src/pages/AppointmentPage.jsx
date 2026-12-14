import { useState } from 'react'
import { useLanguage } from '../i18n/useLanguage'

const APPOINTMENT_WHATSAPP_NUMBER = '918438313532'

function appointmentMessage({ name, phone, purpose, description }, language) {
  const labels = language === 'ta'
    ? ['சந்திப்பு கோரிக்கை', 'பெயர்', 'தொலைபேசி எண்', 'சந்திப்பின் நோக்கம்', 'சுருக்கமான விளக்கம்']
    : ['Appointment request', 'Name', 'Phone number', 'Purpose of appointment', 'Short description']

  return [
    labels[0],
    `${labels[1]}: ${name}`,
    `${labels[2]}: ${phone}`,
    `${labels[3]}: ${purpose}`,
    `${labels[4]}: ${description}`,
  ].join('\n')
}

export function AppointmentPage() {
  const { language, t } = useLanguage()
  const [details, setDetails] = useState({ name: '', phone: '', purpose: '', description: '' })
  const [status, setStatus] = useState('')

  function updateField(event) {
    const { name, value } = event.target
    setDetails((current) => ({ ...current, [name]: value }))
    if (status) setStatus('')
  }

  function submitAppointment(event) {
    event.preventDefault()
    const values = Object.fromEntries(Object.entries(details).map(([key, value]) => [key, value.trim()]))
    if (Object.values(values).some((value) => !value)) {
      setStatus('error')
      return
    }
    if (!/^\+?[\d\s().-]+$/.test(values.phone) || values.phone.replace(/\D/g, '').length < 10 || values.phone.replace(/\D/g, '').length > 15) {
      setStatus('invalidPhone')
      return
    }

    const message = appointmentMessage(values, language)
    const whatsappUrl = `https://wa.me/${APPOINTMENT_WHATSAPP_NUMBER}?text=${encodeURIComponent(message)}`
    setStatus('ready')
    const newWindow = window.open(whatsappUrl, '_blank')
    if (newWindow) newWindow.opener = null
    else window.location.assign(whatsappUrl)
  }

  return (
    <section className="submission-page section-padding" aria-labelledby="appointment-title">
      <div className="submission-page__layout">
        <div className="submission-page__intro">
          <p className="section-kicker">{t('appointment.kicker')}</p>
          <h1 id="appointment-title">{t('appointment.title')}</h1>
          <p>{t('appointment.intro')}</p>
        </div>

        <div className="submission-page__card">
          <h2>{t('appointment.formTitle')}</h2>
          <p>{t('appointment.formNote')}</p>
          <form className="submission-form" onSubmit={submitAppointment}>
            <label>
              {t('appointment.name')}
              <input name="name" autoComplete="name" value={details.name} onChange={updateField} placeholder={t('appointment.namePlaceholder')} maxLength={120} required />
            </label>
            <label>
              {t('appointment.phone')}
              <input name="phone" type="tel" autoComplete="tel" inputMode="tel" value={details.phone} onChange={updateField} placeholder={t('appointment.phonePlaceholder')} maxLength={24} minLength={10} required />
            </label>
            <label className="submission-form__full">
              {t('appointment.purpose')}
              <input name="purpose" value={details.purpose} onChange={updateField} placeholder={t('appointment.purposePlaceholder')} maxLength={160} required />
            </label>
            <label className="submission-form__full">
              {t('appointment.description')}
              <textarea name="description" value={details.description} onChange={updateField} placeholder={t('appointment.descriptionPlaceholder')} maxLength={600} rows={5} required />
            </label>
            <button className="submission-form__submit submission-form__full" type="submit">{t('appointment.submit')}</button>
            {status === 'error' && <p className="submission-status submission-status--error submission-form__full" role="alert">{t('appointment.requiredError')}</p>}
            {status === 'invalidPhone' && <p className="submission-status submission-status--error submission-form__full" role="alert">{t('appointment.phoneError')}</p>}
            {status === 'ready' && <p className="submission-status submission-status--success submission-form__full" role="status">{t('appointment.sendNote')}</p>}
          </form>
        </div>
      </div>
    </section>
  )
}
