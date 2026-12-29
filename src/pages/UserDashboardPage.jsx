import { AccountInvoices } from '../components/common/InvoicePreview'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { getCountryCallingCode, parsePhoneNumberFromString } from 'libphonenumber-js/min'
import { getCountryName, getCountryOptions } from '../data/countries'
import { MenuIcon } from '../components/common/MenuIcon'
import { useLanguage } from '../i18n/useLanguage'
import { localizedValue } from '../i18n/localizedContent'
import { logoutUser } from '../services/userAuthApi'
import { getUserDashboard, updateUserWhatsapp } from '../services/userDashboardApi'
import { formatPaymentAmount } from '../utils/paymentAmount'
import { formatIndiaTime } from '../utils/indiaTime'

function MeetingLink({ url, label }) {
  if (!url) return null
  return <a className="user-dashboard__meeting-link" href={url} target="_blank" rel="noreferrer">Open {label} ↗</a>
}

function getCountryFlag(countryCode) {
  return String.fromCodePoint(...countryCode.split('').map((character) => 127397 + character.charCodeAt(0)))
}

export function UserDashboardPage() {
  const navigate = useNavigate()
  const { language, t } = useLanguage()
  const [dashboard, setDashboard] = useState(null)
  const [error, setError] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isLoggingOut, setIsLoggingOut] = useState(false)
  const [isEditingWhatsapp, setIsEditingWhatsapp] = useState(false)
  const [isSavingWhatsapp, setIsSavingWhatsapp] = useState(false)
  const [whatsappDialCountry, setWhatsappDialCountry] = useState('IN')
  const [whatsappLocalNumber, setWhatsappLocalNumber] = useState('')
  const [whatsappMessage, setWhatsappMessage] = useState('')
  const [whatsappError, setWhatsappError] = useState('')
  const callingCodeOptions = useMemo(() => getCountryOptions(language).flatMap(({ code }) => {
    try {
      return [{ code, callingCode: getCountryCallingCode(code) }]
    } catch {
      return []
    }
  }), [language])

  useEffect(() => {
    const controller = new AbortController()
    getUserDashboard(controller.signal)
      .then(setDashboard)
      .catch((requestError) => {
        if (requestError.name === 'AbortError') return
        if (/authentication|required|session|account not found/i.test(requestError.message)) {
          navigate('/login?returnTo=%2Fdashboard', { replace: true })
          return
        }
        setError(requestError.message)
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [navigate])

  const signOut = async () => {
    setIsLoggingOut(true)
    try {
      await logoutUser()
    } finally {
      navigate('/login', { replace: true })
    }
  }

  const beginWhatsappEdit = () => {
    const current = parsePhoneNumberFromString(dashboard?.user?.whatsappNumber || dashboard?.user?.phone || '')
    setWhatsappDialCountry(current?.country || dashboard?.user?.country || 'IN')
    setWhatsappLocalNumber(current?.nationalNumber || '')
    setWhatsappMessage('')
    setWhatsappError('')
    setIsEditingWhatsapp(true)
  }

  const saveWhatsapp = async (event) => {
    event.preventDefault()
    setWhatsappError('')
    setWhatsappMessage('')
    const parsed = parsePhoneNumberFromString(whatsappLocalNumber, whatsappDialCountry)
    if (!parsed?.isValid()) {
      setWhatsappError('Enter a valid WhatsApp number for the selected country code.')
      return
    }
    setIsSavingWhatsapp(true)
    try {
      const result = await updateUserWhatsapp(parsed.number)
      setDashboard((current) => ({ ...current, user: { ...current.user, whatsappNumber: result.whatsappNumber } }))
      setIsEditingWhatsapp(false)
      setWhatsappMessage('WhatsApp number updated successfully.')
    } catch (requestError) {
      setWhatsappError(requestError.message)
    } finally {
      setIsSavingWhatsapp(false)
    }
  }

  if (isLoading) {
    return <section className="user-dashboard user-dashboard--state"><p>Loading your account…</p></section>
  }

  if (error || !dashboard) {
    return (
      <section className="user-dashboard user-dashboard--state">
        <p>{error || 'Your dashboard could not be loaded.'}</p>
        <Link to="/login"><MenuIcon name="login" />Return to login</Link>
      </section>
    )
  }

  const { user, classRegistrations, deekshaSubmissions } = dashboard
  return (
    <section className="user-dashboard">
      <header className="user-dashboard__hero">
        <div>
          <p className="section-kicker">Your account</p>
          <h1>Welcome, {user.fullName}</h1>
          <p>Keep track of your online class registrations, Deeksha selections, and meeting access in one place.</p>
        </div>
        <button type="button" onClick={signOut} disabled={isLoggingOut}><MenuIcon name="logout" />{isLoggingOut ? 'Signing out…' : 'Log out'}</button>
      </header>

      <section className="user-dashboard__profile" aria-label="Account details">
        <div><span>Email</span><strong>{user.email || '—'}</strong></div>
        <div className="user-dashboard__whatsapp">
          <span>WhatsApp</span>
          {isEditingWhatsapp ? (
            <form onSubmit={saveWhatsapp}>
              <div className="user-dashboard__phone-row">
                <select aria-label="WhatsApp country code" value={whatsappDialCountry} onChange={(event) => setWhatsappDialCountry(event.target.value)}>
                  {callingCodeOptions.map(({ code, callingCode }) => (
                    <option value={code} key={code}>{getCountryFlag(code)} +{callingCode} {code}</option>
                  ))}
                </select>
                <input type="tel" inputMode="tel" autoComplete="tel-national" value={whatsappLocalNumber} onChange={(event) => setWhatsappLocalNumber(event.target.value)} maxLength="30" required autoFocus />
              </div>
              {whatsappError && <small className="is-error" role="alert">{whatsappError}</small>}
              <div className="user-dashboard__profile-actions">
                <button type="submit" disabled={isSavingWhatsapp}>{isSavingWhatsapp ? 'Saving…' : 'Save'}</button>
                <button type="button" disabled={isSavingWhatsapp} onClick={() => { setIsEditingWhatsapp(false); setWhatsappError('') }}>Cancel</button>
              </div>
            </form>
          ) : (
            <>
              <strong>{user.whatsappNumber || user.phone || '—'}</strong>
              <button className="user-dashboard__edit" type="button" onClick={beginWhatsappEdit}>Edit WhatsApp number</button>
              {whatsappMessage && <small className="is-success" role="status">{whatsappMessage}</small>}
            </>
          )}
        </div>
        <div><span>Location</span><strong>{[user.city, getCountryName(user.country)].filter(Boolean).join(', ') || '—'}</strong></div>
      </section>

      <AccountInvoices tamil={language === 'ta'} />
      <section className="user-dashboard__section">
        <div className="user-dashboard__section-heading">
          <div><p className="section-kicker">Classes</p><h2>Your class registrations</h2></div>
          <Link to="/registration"><MenuIcon name="registration" />Register for a class</Link>
        </div>
        {classRegistrations.length ? (
          <div className="user-dashboard__grid">
            {classRegistrations.map((registration) => (
              <article className="user-dashboard__card" key={registration.id}>
                <div className="user-dashboard__card-top">
                  <span>Registration #{registration.id}</span>
                  <b className={['VERIFIED', 'APPROVED'].includes(registration.paymentStatus) ? 'is-verified' : 'is-pending'}>
                    {registration.paymentStatus === 'APPROVED' ? 'Registration approved' : registration.paymentStatus === 'REGISTERED' ? 'Registration received' : registration.paymentStatus === 'VERIFIED' ? 'Payment verified' : 'Payment pending'}
                  </b>
                </div>
                <h3>{localizedValue({ title: registration.classTitle, translations: registration.classTranslations }, 'title', language) || 'Online class registration'}</h3>
                <p>{language === 'ta' ? 'கலந்துகொள்பவர்' : 'Attendee'}: <strong>{registration.attendeeName || user.fullName}</strong>{registration.attendeeRelation && registration.attendeeRelation !== 'SELF' ? ` · ${t(`forms.attendee${registration.attendeeRelation}`)}` : ''}</p>
                {registration.attendeeRelation && registration.attendeeRelation !== 'SELF' && <p>{language === 'ta' ? 'கட்டணம் செலுத்தியவர்' : 'Paid by'}: {registration.payerName || user.fullName}</p>}
                <p>Submitted {formatIndiaTime(registration.createdAt)}{registration.paymentMethod ? ` · ${registration.paymentMethod === 'CASH' ? 'Cash' : registration.paymentMethod === 'BANK_TRANSFER' ? 'Bank transfer' : registration.paymentMethod === 'RAZORPAY' ? 'Razorpay' : 'UPI'}` : ' · No payment collected at registration'}</p>
                {registration.feeAmount != null && <p>Class fee: {formatPaymentAmount(registration.feeAmount, registration.currency)}{registration.nonRefundable && ' · Non-refundable'}</p>}
                {['VERIFIED', 'APPROVED'].includes(registration.paymentStatus) ? (
                  registration.meetingUrl
                    ? <MeetingLink url={registration.meetingUrl} label="class meeting" />
                    : <small>Your registration is approved. The meeting link will be shared by the team shortly.</small>
                ) : <small>Meeting access will appear here after the team approves your registration.</small>}
              </article>
            ))}
          </div>
        ) : <p className="user-dashboard__empty">You have no class registrations in this account yet.</p>}
      </section>

      <section className="user-dashboard__section">
        <div className="user-dashboard__section-heading">
          <div><p className="section-kicker">Deeksha</p><h2>Your Deeksha selections</h2></div>
          <Link to="/deeksha"><MenuIcon name="deeksha" />Explore Deeksha</Link>
        </div>
        {deekshaSubmissions.length ? (
          <div className="user-dashboard__grid">
            {deekshaSubmissions.map((submission) => (
              <article className="user-dashboard__card" key={submission.id}>
                <div className="user-dashboard__card-top"><span>Selection #{submission.id}</span><b className={submission.paymentStatus === 'VERIFIED' ? 'is-verified' : 'is-selected'}>{submission.paymentStatus === 'VERIFIED' ? 'Payment verified' : 'Submitted'}</b></div>
                <p>Submitted {formatIndiaTime(submission.createdAt)}</p>
                {submission.feeAmount != null && <p>Paid {formatPaymentAmount(submission.feeAmount, submission.currency)} via {submission.paymentMethod || 'Razorpay'}</p>}
                <ul className="user-dashboard__programs">
                  {(submission.selectedPrograms || []).map((program) => {
                    const content = (submission.programContent || []).find((item) => String(item.id) === String(program.id)) || program
                    return <li key={`${submission.id}-${program.id}`}>{localizedValue(content, 'title', language)}</li>
                  })}
                </ul>
                {submission.meetingLinks?.length ? (
                  <div className="user-dashboard__meeting-list">
                    {submission.meetingLinks.map((program) => <MeetingLink key={program.id} url={program.meetingUrl} label={localizedValue(program, 'title', language)} />)}
                  </div>
                ) : <small>Your Deeksha meeting details will be shared by the team when they are available.</small>}
              </article>
            ))}
          </div>
        ) : <p className="user-dashboard__empty">You have no Deeksha selections in this account yet.</p>}
      </section>
    </section>
  )
}
