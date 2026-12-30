import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import DateInput from '../components/admin/DateInput'
import { InvoicePreview } from '../components/common/InvoicePreview'
import { getCountryName, getCountryOptions } from '../data/countries'
import { useLanguage } from '../i18n/useLanguage'
import { request } from '../services/apiClient'
import { loadRazorpayCheckout, openRazorpayCheckout } from '../services/razorpayCheckout'
import { formatIndiaDate, indiaTimeInput } from '../utils/indiaTime'
import { formatPaymentAmount as money } from '../utils/paymentAmount'
import '../styles/personalClasses.css'

const adminPath = '/api/admin/personal-classes'
const path = '/api/personal-classes/'
const countries = getCountryOptions('en')
const send = (url, data, method = 'POST') => request(url, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
})

function Fee({ amount }) {
  return <label>Amount (INR)<input type="number" name="amount" min="1" max="500000" step="0.01" required defaultValue={amount} /></label>
}

function CodeCard({ row, refresh }) {
  const [editing, setEditing] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const paid = row.status === 'VERIFIED'
  const status = paid ? 'Paid' : row.expired ? 'Expired' : row.user_id ? 'Assigned' : 'Available'
  async function save(event) {
    event.preventDefault()
    setBusy(true)
    try {
      await send(adminPath + '/' + row.id, Object.fromEntries(new FormData(event.currentTarget)), 'PATCH')
      await refresh()
      setEditing(false)
      setMessage('Amount updated.')
    } catch (error) { setMessage(error.message) } finally { setBusy(false) }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(row.code)
      setMessage('Code copied.')
    } catch { setMessage('Select the code and copy it manually.') }
  }
  return (
    <article className="personal-card">
      <div className="personal-row"><h3>{row.title}</h3><strong className="personal-tag">{status}</strong></div>
      <p>{getCountryName(row.country)} · {money(row.inr_paise / 100)} · Expires {formatIndiaDate(row.expiry)} IST</p>
      <div className="personal-row">
        <code>{row.code}</code>
        {status === 'Available' && <>
          <button type="button" onClick={copy}>Copy code</button>
          <button type="button" onClick={() => setEditing(!editing)}>{editing ? 'Cancel' : 'Edit amount'}</button>
        </>}
      </div>
      {editing && <form className="personal-row" onSubmit={save}>
        <Fee amount={row.inr_paise / 100} /><button disabled={busy}>Save amount</button>
      </form>}
      {row.user_id && <>
        <p>{row.full_name} · {row.registrationCode} · {row.billing_phone} · {row.billing_email}</p>
        {row.razorpay_order_id && <p>{money(row.fee_amount, row.currency)} · {row.razorpay_order_id} {row.razorpay_payment_id}</p>}
        <InvoicePreview kind="personal" item={{ ...row, programs: [{ title: row.title }], method: 'RAZORPAY' }} />
      </>}
      {message && <p role="status">{message}</p>}
    </article>
  )
}

export function AdminPersonalClasses() {
  const [rows, setRows] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [today] = useState(() => indiaTimeInput(Date.now()).slice(0, 10))
  const [revision, setRevision] = useState(0)
  function refresh() { setRevision(n => n + 1) }
  useEffect(() => {
    const controller = new AbortController()
    request(adminPath, { signal: controller.signal }).then(setRows)
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [revision])

  async function generate(event) {
    event.preventDefault()
    const form = event.currentTarget
    setBusy(true)
    setError('')
    try {
      await send(adminPath, Object.fromEntries(new FormData(form)))
      form.reset()
      refresh()
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }
  return (
    <section className="personal">
      <h1>Personal Classes</h1>
      <form className="personal-card" onSubmit={generate}>
        <h2>Generate an access code</h2>
        <p>Share each code with one customer. The first account to start checkout reserves the code and locks the amount.</p>
        <div className="personal-grid">
          <label>Class name<input name="title" maxLength={90} required defaultValue="Personal class" /></label>
          <Fee />
          <label>Country<select name="country" defaultValue="IN">{countries.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
          <label>Valid through (IST)<DateInput name="expiry" min={today} required /></label>
        </div>
        <button disabled={busy}>{busy ? 'Creating…' : 'Generate code'}</button>
        {error && <p role="alert">{error}</p>}
      </form>
      <div className="personal-row"><h2>Access codes</h2><button onClick={refresh}>Refresh</button></div>
      {!rows ? <p>Loading…</p> : !rows.length ? <p>No codes yet.</p> :
        rows.map(row => <CodeCard key={row.id} row={row} refresh={refresh} />)}
    </section>
  )
}

export function PersonalClassesPage() {
  const { t, language } = useLanguage()
  const ta = language === 'ta'
  const [code, setCode] = useState('')
  const [quote, setQuote] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function check(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try { setQuote(await send(path + 'quote', { code })) }
    catch (err) { setError(ta && [404, 410].includes(err.status) ? 'குறியீடு தவறானது, காலாவதியானது அல்லது ஏற்கெனவே பயன்படுத்தப்பட்டது.' : err.message) }
    finally { setBusy(false) }
  }

  async function pay() {
    setBusy(true)
    setError('')
    try {
      await loadRazorpayCheckout()
      const order = await send(path + 'checkout', { ...quote, code })
      if (!order.paid) {
        const payment = await openRazorpayCheckout(order, quote.title, t('recordings.cancelled'))
        await send(path + 'verify', payment)
      }
      setQuote({ ...quote, paid: true })
    } catch (err) {
      setQuote(null)
      setError(err.message)
    } finally { setBusy(false) }
  }

  return (
    <section className="personal personal-customer">
      <h1>{t('navigation.personal')}</h1>
      <div className="personal-card">
        {!quote ? <form onSubmit={check}>
          <label>{ta ? 'நிர்வாகி வழங்கிய அணுகல் குறியீடு' : 'Access code from the administrator'}
            <input required name="code" value={code} onChange={e => setCode(e.target.value.toUpperCase())}
              autoComplete="off" spellCheck={false} maxLength={32} />
          </label>
          <button disabled={busy || !code.trim()}>{t('recordings.continue')}</button>
        </form> : <>
          <h2>{quote.title}</h2>
          <p>{getCountryName(quote.country, language)} · {t('recordings.expires')} {formatIndiaDate(quote.expiry)} IST</p>
          <div className="personal-total">
            <span>INR · {money(quote.inrPaise / 100)}</span>
            {quote.currency !== 'INR' && <strong>{money(quote.feeAmount, quote.currency)}</strong>}
          </div>
          {quote.paid ? <p role="status">{t('recordings.paid')} · <Link to="/dashboard">{ta ? 'எனது கணக்கு' : 'My account'}</Link></p> : <>
            <p>{ta ? 'கட்டணம் செலுத்தத் தொடங்கியதும் இந்தக் குறியீடு உங்கள் கணக்கிற்கு மட்டும் ஒதுக்கப்படும்.' : 'Starting checkout reserves this code for your account only.'}</p>
            <button disabled={busy} onClick={pay}>{t('recordings.buy')} · {money(quote.feeAmount, quote.currency)}</button>
          </>}
          <button className="personal-reset" disabled={busy} onClick={() => { setCode(''); setQuote(null) }}>
            {ta ? 'வேறு குறியீடு' : 'Use another code'}
          </button>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  )
}
