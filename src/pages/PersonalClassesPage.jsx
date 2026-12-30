import { useEffect, useState } from 'react'
import { GuestFields } from '../components/common/GuestFields'
import { RegistrationAccess } from '../components/common/RegistrationAccess'
import { useRegistrationAccess } from '../hooks/useRegistrationAccess'
import { guestDetails } from '../utils/guestCheckout'
import { Link, useSearchParams } from 'react-router-dom'
import DateInput from '../components/admin/DateInput'
import { InvoicePreview } from '../components/common/InvoicePreview'
import { getCountryName, getCountryOptions } from '../data/countries'
import { useLanguage } from '../i18n/useLanguage'
import { request } from '../services/apiClient'
import { loadRazorpayCheckout, openRazorpayCheckout } from '../services/razorpayCheckout'
import { formatIndiaDate, formatIndiaTime, indiaTimeInput } from '../utils/indiaTime'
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
  const status = paid ? 'Paid' : row.expired ? 'Expired' : (row.user_id || row.guest) ? 'Assigned' : 'Available'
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
      {(row.user_id || row.guest) && <>
        <p>{row.full_name} · {row.registrationCode || 'Guest'} · {row.billing_phone} · {row.guest ? row.guest_city : row.billing_email}</p>
        {row.razorpay_order_id && <p>{money(row.fee_amount, row.currency)} · {row.razorpay_order_id} {row.razorpay_payment_id}</p>}
        <PersonalInvoice row={row} />
      </>}
      {message && <p role="status">{message}</p>}
    </article>
  )
}

function PersonalInvoice({ row }) {
  return <InvoicePreview kind="personal" item={{ ...row, programs: [{ title: row.title }], method: 'RAZORPAY' }} />
}

function PaymentHistory({ rows, refresh }) {
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const term = search.trim().toLowerCase()
  const timestamp = row => row.payment_verified_at || row.created_at
  const payments = (rows ?? []).filter(row => row.razorpay_order_id &&
    (!status || row.status === status) &&
    (!term || [row.title, row.code, row.full_name, row.registrationCode || 'Guest', row.billing_email,
      row.billing_phone, row.invoice_id, row.razorpay_payment_id, row.razorpay_order_id]
      .some(value => value?.toLowerCase().includes(term))))
    .sort((a, b) => Date.parse(timestamp(b)) - Date.parse(timestamp(a)))

  return <>
    <div className="personal-row">
      <h2>Payment history{rows && ' (' + payments.length + ')'}</h2>
      <button onClick={refresh}>Refresh</button>
    </div>
    <div className="personal-filters">
      <label>Search payments
        <input type="search" value={search} onChange={e => setSearch(e.target.value)}
          placeholder="Customer, class, code, invoice or transaction ID" />
      </label>
      <label>Payment status
        <select value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All statuses</option>
          <option value="VERIFIED">Paid</option>
          <option value="CREATED">Unconfirmed</option>
        </select>
      </label>
    </div>
    {!rows ? <p>Loading…</p> : !payments.length ? <p>{term || status ? 'No matching payments.' : 'No payment orders yet.'}</p> :
      payments.map(row => {
        const paid = row.status === 'VERIFIED'
        return (
          <article key={row.id} className="personal-card">
            <div className="personal-row">
              <h3>{row.title}</h3>
              <strong className="personal-tag" data-paid={paid}>{paid ? 'Paid' : 'Unconfirmed'}</strong>
            </div>
            <p>{paid ? 'Paid' : 'Checkout started'} · {formatIndiaTime(timestamp(row))}</p>
            <strong>{row.full_name} · {row.registrationCode || 'Guest'}</strong>
            <p>{[row.billing_phone, row.billing_email, row.guest_city, getCountryName(row.country)].filter(Boolean).join(' · ')}</p>
            <div className="personal-row">
              <strong>{money(row.fee_amount, row.currency)}{row.currency !== 'INR' && ' · ' + money(row.inr_paise / 100)}</strong>
              <PersonalInvoice row={row} />
            </div>
            <dl className="personal-references">
              <dt>Order ID</dt><dd>{row.razorpay_order_id}</dd>
              <dt>Payment ID</dt><dd>{row.razorpay_payment_id || '—'}</dd>
              <dt>Invoice</dt><dd>{row.invoice_id || (paid ? 'BF-PC-' + row.razorpay_order_id + ' (Foundation)' : 'No invoice issued')}</dd>
            </dl>
          </article>
        )
      })}
  </>
}

export function AdminPersonalClasses() {
  const [params] = useSearchParams()
  const history = params.get('view') === 'payments'
  const [rows, setRows] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [today] = useState(() => indiaTimeInput(Date.now()).slice(0, 10))
  const [revision, setRevision] = useState(0)
  function refresh() { setError(''); setRevision(n => n + 1) }
  useEffect(() => {
    const controller = new AbortController()
    request(adminPath, { signal: controller.signal }).then(setRows)
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [revision, history])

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
      <nav className="personal-nav" aria-label="Personal classes">
        <Link to="." aria-current={!history ? 'page' : undefined}>Access codes</Link>
        <Link to="?view=payments" aria-current={history ? 'page' : undefined}>Payment history</Link>
      </nav>
      {error && <p role="alert">{error}</p>}
      {history ? <PaymentHistory rows={rows} refresh={refresh} /> : <>
        <form className="personal-card" onSubmit={generate}>
          <h2>Generate an access code</h2>
          <p>Share each code with one customer. The first customer to start checkout reserves the code and locks the amount.</p>
          <div className="personal-grid">
            <label>Class name<input name="title" maxLength={90} required defaultValue="Personal class" /></label>
            <Fee />
            <label>Country<select name="country" defaultValue="IN">{countries.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
            <label>Valid through (IST)<DateInput name="expiry" min={today} required /></label>
          </div>
          <button disabled={busy}>{busy ? 'Creating…' : 'Generate code'}</button>
        </form>
        <div className="personal-row"><h2>Access codes</h2><button onClick={refresh}>Refresh</button></div>
        {!rows ? <p>Loading…</p> : !rows.length ? <p>No codes yet.</p> :
          rows.map(row => <CodeCard key={row.id} row={row} refresh={refresh} />)}
      </>}
    </section>
  )
}

export function PersonalClassesPage() {
  const access = useRegistrationAccess('personal-classes', () => {})
  return (
    <RegistrationAccess access={access}>
      <PersonalCheckout guest={access.guest} />
    </RegistrationAccess>
  )
}

function PersonalCheckout({ guest }) {
  const [form, setForm] = useState({ fullName: '', city: '', country: '', phone: '' })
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
    try {
      const result = await send(path + 'quote', { code, guest })
      setQuote(result)
      setForm(current => ({ ...current, country: result.country }))
    }
    catch (err) { setError(ta && [404, 410].includes(err.status) ? 'குறியீடு தவறானது, காலாவதியானது அல்லது ஏற்கெனவே பயன்படுத்தப்பட்டது.' : err.message) }
    finally { setBusy(false) }
  }

  async function pay(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const details = guest ? { ...guestDetails(form, t('access.invalid')), fullName: form.fullName } : {}
      await loadRazorpayCheckout()
      const order = await send(path + 'checkout', { ...quote, code, ...details })
      if (!order.paid) {
        const payment = await openRazorpayCheckout(order, quote.title, t('recordings.cancelled'))
        await send(path + 'verify', { ...payment, guest })
      }
      setQuote({ ...quote, paid: true })
    } catch (err) {
      if (err.status || err.message === t('recordings.cancelled')) setQuote(null)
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
          {quote.paid ? <p role="status">{t('recordings.paid')} · {guest
            ? (ta ? 'உங்கள் பதிவு உறுதி செய்யப்பட்டது.' : 'Your personal class is confirmed.')
            : <Link to="/dashboard">{ta ? 'எனது கணக்கு' : 'My account'}</Link>}</p> : <form onSubmit={pay}>
            {guest ? <div className="personal-guest">
              <h3>{t('access.guestTitle')}</h3>
              <label>{t('forms.fullName')}
                <input name="fullName" required maxLength={100} autoComplete="name" value={form.fullName}
                  disabled={busy} onChange={e => setForm({ ...form, fullName: e.target.value })} />
              </label>
              <GuestFields form={form} setForm={setForm} fixedCountry disabled={busy} />
              <p>{ta ? 'நாடு குறியீட்டின்படி தேர்வாகும். மீண்டும் பணம் செலுத்த முயற்சிக்க இதே உலாவியையும் விவரங்களையும் பயன்படுத்தவும்.' : 'The code sets your country. To retry, use this browser and the same guest details.'}</p>
            </div> : <p>{ta ? 'கட்டணம் செலுத்தத் தொடங்கியதும் இந்தக் குறியீடு உங்கள் கணக்கிற்கு மட்டும் ஒதுக்கப்படும்.' : 'Starting checkout reserves this code for your account only.'}</p>}
            <button disabled={busy}>{t('recordings.buy')} · {money(quote.feeAmount, quote.currency)}</button>
          </form>}
          <button className="personal-reset" disabled={busy} onClick={() => { setCode(''); setQuote(null); setError(''); setForm({ fullName: '', city: '', country: '', phone: '' }) }}>
            {ta ? 'வேறு குறியீடு' : 'Use another code'}
          </button>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
  )
}
