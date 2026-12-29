import { createPortal } from 'react-dom'
import { Navigate, Route, Routes, useMatch, useNavigate } from 'react-router-dom'
import { DashboardLayout } from '../components/common/DashboardLayout'
import { AdminUsersManager } from '../components/admin/AdminUsersManager'
import UserId from '../components/common/UserId'
import StaffStudents from '../components/StaffStudents'
import { ClassLinkDialog } from '../components/admin/ClassLinkDialog'
import { useCallback, useEffect, useId, useState } from 'react'
import { request } from '../services/apiClient'
import { GuestFields } from '../components/common/GuestFields'
import { guestDetails } from '../utils/guestCheckout'
import { getCountryName, getCountryOptions } from '../data/countries'
import { formatIndiaTime } from '../utils/indiaTime'
import '../styles/staff.css'

const types = { class: 'Class', deeksha: 'Deeksha', recording: 'Recording' }
const countries = getCountryOptions('en')
const send = (path, body, method = 'POST') => request('/api/' + path, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

function PasswordField({ label, login = false }) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  return (
    <div className="staff-password">
      <label htmlFor={id}>{label}</label>
      <div>
        <input id={id} name="password" type={visible ? 'text' : 'password'} required minLength={8} maxLength={256}
          autoCapitalize="none" spellCheck={false} autoComplete={login ? 'current-password' : 'new-password'} />
        <button type="button" aria-controls={id} aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible(!visible)}>{visible ? 'Hide' : 'Show'}</button>
      </div>
    </div>
  )
}

function LinkReceipt({ row, onSaved, onCancel }) {
  const kind = row.kind === 'class' ? 'deeksha' : 'class'
  const [options, setOptions] = useState([])
  const [id, setId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const item = options.find(option => option.id === id)
  useEffect(() => {
    const controller = new AbortController()
    request('/api/admin/staff/link-options/' + kind, { signal: controller.signal })
      .then(setOptions).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [kind])

  async function link(event) {
    event.preventDefault()
    if (busy || !item) return
    setBusy(true)
    setError('')
    const total = new FormData(event.currentTarget).get('total')
    try {
      const saved = await send('admin/staff/receipts/' + row.id + '/link', {
        itemId: id, title: item.title, selection: item.selection, reference: row.reference, total, confirmed: true,
      })
      onSaved('Receipt #' + saved.id + ' linked to #' + row.id + ' for ' + row.name + '.')
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  return (
    <form className="staff-link" onSubmit={link}>
      <strong>Use transfer {row.reference} for {row.name}</strong>
      <label>Add {types[kind]}
        <select required value={id} onChange={e => setId(e.target.value)}>
          <option value="">Select…</option>
          {options.map(option => <option key={option.id} value={option.id}>{option.title} · ₹{option.amount} · #{option.id}</option>)}
        </select>
      </label>
      {item && <p>Combined fees · ₹{(Number(row.amount) + Number(item.amount)).toFixed(2)}</p>}
      <label>Total received in the original bank transaction (₹)
        <input name="total" type="number" step="0.01" min="0.01" required />
      </label>
      <label className="staff-check"><input type="checkbox" required />I checked the transfer and confirm it covers both registrations for this customer. Grant access now.</label>
      {error && <p role="alert">{error}</p>}
      <div className="staff-row">
        <button type="button" className="staff-secondary" disabled={busy} onClick={onCancel}>Cancel</button>
        <button disabled={busy || !item}>Link & register</button>
      </div>
    </form>
  )
}

function Receipts({ admin = false, refresh }) {
  const [rows, setRows] = useState([])
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [linkId, setLinkId] = useState(null)
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    request(admin ? '/api/admin/staff/receipts?search=' + encodeURIComponent(search) : '/api/staff/receipts', { signal: controller.signal })
      .then(data => { setRows(data); setError('') }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [admin, refresh, search, revision])
  return (
    <section className="staff-box">
      <h2>{admin ? 'Staff receipts' : 'My receipts'}</h2>
      <small>{admin ? 'Latest 100 registrations · INR' : 'Latest 100 registrations'}</small>
      {admin && <form onSubmit={event => {
        event.preventDefault()
        setSearch(new FormData(event.currentTarget).get('search').trim())
        setNotice('')
        setLinkId(null)
        setRevision(n => n + 1)
      }}>
        <label>Transaction reference or receipt number<input type="search" name="search" maxLength={80} /></label>
        <button className="staff-secondary">Search receipts</button>
      </form>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!rows.length && !error && <p>No receipts found.</p>}
      {rows.map(row => <div className="staff-row" key={row.id}>
        <div><strong>#{row.id} · {row.name}</strong><UserId code={row.registrationCode} /><small>{row.phone} · {types[row.kind]} · {row.title}</small>
          <small>{row.linkedByAdmin ? 'Linked by admin ' + row.linkedByAdmin : 'Added by ' + row.username} · {formatIndiaTime(row.createdAt)}</small>
          {row.pairedId && <small>Same payment as receipt #{row.pairedId}</small>}</div>
        {admin && <>
          <div><strong>₹{row.amount}</strong><small>{row.method.replace('_', ' ')} {row.reference}</small>
            {row.combinedTotal && <small>Combined total · ₹{row.combinedTotal}</small>}</div>
          {!row.pairedId && row.reference && row.kind !== 'recording' && (linkId === row.id
            ? <LinkReceipt row={row} onCancel={() => setLinkId(null)} onSaved={message => {
              setLinkId(null)
              setNotice(message)
              setRevision(n => n + 1)
            }} />
            : <button className="staff-secondary" onClick={() => setLinkId(row.id)}>
              Link {row.kind === 'class' ? 'Deeksha' : 'Class'}
            </button>)}
        </>}
      </div>)}
    </section>
  )
}

export function StaffManager() {
  const [challenge, setChallenge] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    request('/api/admin/staff').then(data => setAccounts(data.accounts)).catch(err => setError(err.message))
  }, [])

  async function save(data, id, form) {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (!id && !challenge) {
        setChallenge(await send('admin/staff/otp', data))
        return
      }
      if (!id) data = { challengeId: challenge.challengeId, code: data.code }
      const saved = await send(id ? 'admin/staff/' + id : 'admin/staff', data, id ? 'PATCH' : 'POST')
      setAccounts(list => [saved, ...list.filter(row => row.id !== saved.id)])
      if (!id) setChallenge(null)
      form?.reset()
      setNotice(saved.username + (id ? ' updated.' : ' created.'))
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  function submit(event, id) {
    event.preventDefault()
    const form = event.currentTarget
    save(Object.fromEntries(new FormData(form)), id, form)
  }

  return (
    <div className="staff-ui">
      <section className="staff-box">
        <h2>Create staff login</h2>
        <p>Verify the staff mobile number by SMS before creating the account. Staff can confirm offline payments and grant access immediately. Share the <a href="/staff" target="_blank" rel="noreferrer">staff login</a> only with trusted team members.</p>
        <form className="staff-grid" onSubmit={event => submit(event)}>
          {challenge ? <>
            <div>
              <p>SMS sent to {challenge.username}. The code expires in 5 minutes.</p>
              <label>SMS verification code<input name="code" inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]{6}" maxLength={6} required /></label>
              <small>For a new code, go back and request one after 60 seconds.</small>
            </div>
            <div className="staff-row">
              <button type="button" className="staff-secondary" disabled={busy}
                onClick={() => { setChallenge(null); setError('') }}>Back</button>
              <button disabled={busy}>{busy ? 'Verifying…' : 'Verify & create staff'}</button>
            </div>
          </> : <>
          <label>Indian mobile number<input type="tel" name="username" maxLength={20} autoComplete="off" placeholder="+91 or 10 digits" required /></label>
          <PasswordField key={accounts.length} label="Password · 8+ characters" />
          <button disabled={busy}>{busy ? 'Sending…' : 'Send OTP'}</button>
          </>}
        </form>
        {error && <p role="alert">{error}</p>}
        {notice && <p role="status">{notice}</p>}
        {accounts.map(account => <div key={account.id} className="staff-row">
          <div><strong>{account.username}</strong><small>Staff #{account.id}</small><small>{account.enabled ? 'Active' : 'Disabled'}</small></div>
          <details><summary>Reset password</summary>
            <form onSubmit={event => submit(event, account.id)}>
              <PasswordField label="New password · 8+ characters" />
              <button disabled={busy}>Save password</button>
            </form>
          </details>
          <button className="staff-secondary" disabled={busy} onClick={() => save({ enabled: !account.enabled }, account.id)}>
            {account.enabled ? 'Disable' : 'Enable'}
          </button>
        </div>)}
      </section>
      <Receipts admin />
    </div>
  )
}

function Registration({ programs, onComplete, onExpired }) {
  const [kind, setKind] = useState('class')
  const [deekshaId, setDeekshaId] = useState('')
  const [itemId, setItemId] = useState('')
  const [guest, setGuest] = useState({ city: '', country: 'IN', phone: '' })
  const [member, setMember] = useState(false)
  const [lookup, setLookup] = useState('')
  const [customer, setCustomer] = useState(null)
  const [method, setMethod] = useState('CASH')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState(null)
  const combined = kind === 'combined'
  const primary = combined ? 'class' : kind
  const deeksha = combined && programs.deeksha.find(entry => entry.id === deekshaId)
  const item = programs[primary].find(entry => entry.id === itemId)
  const linked = member || kind === 'recording'

  async function run(action) {
    setBusy(true)
    setError('')
    try { await action() } catch (err) {
      if (err.status === 401) onExpired()
      else setError(err.message)
    } finally { setBusy(false) }
  }

  function prepare(event) {
    event.preventDefault()
    if (!item || (combined && !deeksha) || (linked && !customer) || busy) return
    const values = Object.fromEntries(new FormData(event.currentTarget))
    if (!linked) {
      values.name = values.name.trim()
      if (!values.name || !guest.city.trim()) {
        setError('Enter the customer’s name and city.')
        return
      }
      try {
        const { phone, city } = guestDetails(guest, 'Check the WhatsApp number and calling code.')
        values.phone = phone
        values.city = city
      } catch (err) {
        setError(err.message)
        return
      }
    }
    setReview({ ...values, kind: primary, itemId,
      ...(deeksha ? { deeksha: { itemId: deeksha.id, title: deeksha.title, selection: deeksha.selection } } : {}), title: item.title, selection: item.selection, method,
      ...(linked ? { lookup, userId: customer.id, name: customer.name } : {}) })
    setError('')
  }

  return (
    <section className="staff-box">
      <h2>{review ? 'Confirm payment & access' : 'Register a customer'}</h2>
      <form hidden={!!review} onSubmit={prepare}>
        <fieldset disabled={busy}>
          <div className="staff-grid">
            <label>Registration type
              <select value={kind} onChange={e => { setKind(e.target.value); setItemId(''); setDeekshaId(''); setError('') }}>
                <option value="combined">Class + Deeksha · one payment</option>
                {Object.entries(types).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            <label>{types[primary]}
              <select required value={itemId} onChange={e => setItemId(e.target.value)}>
                <option value="">{programs[primary].length ? 'Select…' : 'No items available'}</option>
                {programs[primary].map(row => <option key={row.id} value={row.id}>{row.title} · #{row.id}</option>)}
              </select>
            </label>
          </div>
          {combined && <label>Deeksha
            <select required value={deekshaId} onChange={e => setDeekshaId(e.target.value)}>
              <option value="">Select…</option>
              {programs.deeksha.map(row => <option key={row.id} value={row.id}>{row.title} · #{row.id}</option>)}
            </select>
            <small>Enter the customer and payment once. Both registrations will be confirmed together.</small>
          </label>}
          {item?.deleteAt && <small>Viewing ends {formatIndiaTime(item.deleteAt)}</small>}
          {kind !== 'recording' && <label>Customer type
            <select value={member ? 'member' : 'guest'} onChange={e => { setMember(e.target.value === 'member'); setCustomer(null) }}>
              <option value="guest">Guest · no account</option><option value="member">Registered customer</option>
            </select>
          </label>}
          {linked ? <>
            <label>Registered email or customer ID
              <input required value={lookup} maxLength={320} onChange={e => { setLookup(e.target.value); setCustomer(null); setError('') }} />
            </label>
            <button type="button" className="staff-secondary" disabled={!lookup.trim()}
              onClick={() => run(async () => setCustomer(await send('staff/customer', { lookup })))}>Check account</button>
            {customer && <p role="status">{customer.name}<UserId code={customer.registrationCode} /></p>}
            {kind === 'recording' && !customer?.linked && <small>Recordings require an account linked to Google.</small>}
            <div className="staff-grid">
              {customer?.hasPhone ? <p>Using the registered WhatsApp number.</p>
                : <label>WhatsApp number<input type="tel" name="phone" required maxLength={22} placeholder="+91…" /></label>}
              <label>City (optional)<input name="city" maxLength={100} /></label>
              <label>Country<select name="country" defaultValue="IN">{countries.map(c => <option key={c.code} value={c.code}>{c.label}</option>)}</select></label>
            </div>
          </> : <div className="staff-grid staff-guest">
            <label>Customer name *<input name="name" required maxLength={120} autoComplete="off" /></label>
            <GuestFields form={guest} setForm={setGuest} disabled={busy} />
          </div>}
          <div className="staff-grid">
            <label>Payment received by<select value={method} onChange={e => setMethod(e.target.value)}>
              <option value="CASH">Cash</option><option value="UPI">UPI</option><option value="BANK_TRANSFER">Bank transfer</option>
            </select></label>
            {method !== 'CASH' && <label>Transaction reference<input name="reference" required minLength={4} maxLength={80} /></label>}
          </div>
          <button disabled={!item || (combined && !deeksha) || (linked && !customer) || (kind === 'recording' && !customer?.linked)}>Review registration</button>
        </fieldset>
      </form>
      {review && <form onSubmit={event => {
        event.preventDefault()
        if (!busy) run(async () => onComplete(await send('staff/registrations', { ...review, confirmed: true })))
      }}>
        <p><strong>{review.name}</strong><UserId code={customer?.registrationCode} /><small>{linked ? lookup : review.phone}</small>
          {!linked && <small>{review.city} · {getCountryName(review.country, 'en')}</small>}</p>
        <p>{types[primary]} · {review.title} · #{itemId}</p>
        {review.deeksha && <p>Deeksha · {review.deeksha.title} · #{review.deeksha.itemId}</p>}
        <label className="staff-check"><input type="checkbox" required />I received the full amount{combined ? ' for both programs in one payment' : ''} and have the customer’s consent to register them.</label>
        <div className="staff-row">
          <button type="button" disabled={busy} className="staff-secondary" onClick={() => { setReview(null); setError('') }}>Edit</button>
          <button disabled={busy}>{busy ? 'Saving…' : 'Confirm & register'}</button>
        </div>
      </form>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}

const staffRoutes = [
  { id: 'register', label: 'Register', icon: '+' },
  { id: 'class-students', label: 'Class students', icon: '▤' },
  { id: 'deeksha-students', label: 'Deeksha students', icon: '◆' },
  { id: 'users', label: 'Users', icon: '◎' },
  { id: 'receipts', label: 'My receipts', icon: '▧' },
]

function StudentPage({ kind, onExpired }) {
  const [invite, setInvite] = useState(null)
  return (
    <>
      <StaffStudents kind={kind} onInvite={setInvite} onExpired={onExpired} />
      {invite && createPortal(<ClassLinkDialog scope={invite} onClose={() => setInvite(null)} />, document.body)}
    </>
  )
}

export function StaffPage() {
  const navigate = useNavigate()
  const registering = useMatch('/staff/register')
  const [checking, setChecking] = useState(true)
  const [staff, setStaff] = useState(null)
  const [programs, setPrograms] = useState(null)
  const [receipt, setReceipt] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request('/api/staff/session', { signal: controller.signal }).then(setStaff)
      .catch(err => { if (err.status !== 401 && !controller.signal.aborted) setError(err.message) })
      .finally(() => { if (!controller.signal.aborted) setChecking(false) })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!staff) return
    const controller = new AbortController()
    request('/api/staff/programs', { signal: controller.signal }).then(setPrograms)
      .catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [staff])

  const clear = useCallback(() => {
    setStaff(null)
    setPrograms(null)
    setReceipt(null)
    setError('')
  }, [])

  async function authenticate(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      if (staff) {
        await send('staff/logout', {})
        clear()
        navigate('/staff', { replace: true })
      } else setStaff(await send('staff/login', Object.fromEntries(new FormData(event.currentTarget))))
    } catch (err) { setError(err.message) } finally { setBusy(false) }
  }

  if (checking) return <p className="staff-page" role="status">Checking staff session…</p>
  if (!staff) return (
    <div className="staff-page staff-ui">
      <header><div><small>Brahmam Foundation</small><h1>Staff login</h1></div></header>
      {error && <p role="alert">{error}</p>}
      <form className="staff-box staff-login" onSubmit={authenticate}>
        <label>Mobile number or existing username<input name="username" required autoComplete="username" autoCapitalize="none" /></label>
        <PasswordField label="Password" login />
        <button disabled={busy}>{busy ? 'Please wait…' : 'Sign in'}</button>
      </form>
    </div>
  )

  return (
    <DashboardLayout
      area="staff"
      title="Staff desk"
      menuTitle="Staff desk"
      items={staffRoutes}
      account={<>
        <strong>{staff.username}</strong>
        <button className="admin-button admin-button--quiet" disabled={busy} onClick={authenticate}>Sign out</button>
      </>}
    >
      <div className="staff-workspace staff-ui">
        {error && <p role="alert">{error}</p>}
        {/* Keep the registration draft mounted while staff look up a customer. */}
        <div hidden={!registering} className="staff-register">
          {receipt ? <section className="staff-box" role="status">
            <h2>Registration complete · #{receipt.id}{receipt.deeksha && ' + #' + receipt.deeksha.id}</h2>
            <p>{receipt.name} · {receipt.title}<UserId code={receipt.registrationCode} /></p>
            {receipt.meetingUrl && <p>Meeting link <a href={receipt.meetingUrl} target="_blank" rel="noreferrer">{receipt.meetingUrl}</a></p>}
            {receipt.deeksha && <p>Deeksha · {receipt.deeksha.title}
              {receipt.deeksha.meetingUrl && <> · <a href={receipt.deeksha.meetingUrl} target="_blank" rel="noreferrer">Deeksha meeting link</a></>}</p>}
            <button onClick={() => setReceipt(null)}>Register another customer</button>
          </section> : programs && <Registration programs={programs} onComplete={setReceipt} onExpired={clear} />}
        </div>
        <Routes>
          <Route path="register" element={null} />
          <Route path="class-students" element={<StudentPage key="class" kind="class" onExpired={clear} />} />
          <Route path="deeksha-students" element={<StudentPage key="deeksha" kind="deeksha" onExpired={clear} />} />
          <Route path="users" element={<AdminUsersManager staff onExpired={clear} />} />
          <Route path="receipts" element={<Receipts refresh={receipt?.id} />} />
          <Route path="*" element={<Navigate to="/staff/register" replace />} />
        </Routes>
      </div>
    </DashboardLayout>
  )
}
