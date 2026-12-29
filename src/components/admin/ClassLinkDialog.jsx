import UserId from '../common/UserId'
import DateInput from './DateInput'
import { useEffect, useRef, useState } from 'react'
import { getClassLinkBatch, getClassLinkDefaults, previewClassLinks, saveClassLinkDefaults, sendClassLinks } from '../../services/submissionsApi'
import { formatIndiaDate, formatIndiaTime } from '../../utils/indiaTime'
import '../../styles/class-links.css'

export function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" width="19" height="19" aria-hidden="true">
      <path d="M3.7 16.8a9.6 9.6 0 1 1 3.5 3.5L2 22z" />
      <path fill="currentColor" stroke="none" d="M8 6.6c-.7.2-1.6 1.4-1.4 2.7.4 3.6 5.2 8.1 8.7 7.9 1.5-.1 2.3-1.1 2.4-2.3.1-.4-2.8-1.9-3.1-1.6l-1.1 1.3c-1.8-.7-3.3-2.1-4.1-3.8l1.1-1.2c.3-.4-.9-3-1.2-3z" />
    </svg>
  )
}

const labels = {
  QUEUED: 'Queued', SENDING: 'Sending…', ACCEPTED: 'Accepted by Meta', SENT: 'Sent',
  DELIVERED: 'Delivered', READ: 'Read', FAILED: 'Failed', UNKNOWN: 'Unconfirmed',
}

export function ClassLinkAction({ item, onOpen }) {
  const last = item.classLink
  const allowed = item.classId && ['VERIFIED', 'APPROVED'].includes(item.paymentStatus)
  const busy = ['QUEUED', 'SENDING'].includes(last?.status)
  return (
    <div className="class-link-action">
      {allowed && (
        <button type="button" disabled={busy} onClick={onOpen} aria-label={`WhatsApp class link for ${item.fullName}`}>
          <WhatsAppIcon />{busy ? labels[last.status] : last?.status === 'FAILED' ? 'Retry link' : last ? 'Resend link' : 'Send link'}
        </button>
      )}
      {last && !busy && (
        <div className="class-link-state" data-status={last.status}>
          <b>{labels[last.status]}</b>
          <small>+{last.recipient} · {formatIndiaTime(last.updatedAt)}</small>
          {last.error && <small>{last.error}</small>}
        </div>
      )}
      {!last && <small>{allowed ? 'Not sent' : item.classId ? 'Approval required' : 'No class'}</small>}
    </div>
  )
}

function SendProgress({ batch, recipients, staff }) {
  const [messages, setMessages] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function poll() {
      try {
        const data = await getClassLinkBatch(batch.batchId, controller.signal, staff)
        setMessages(data.messages)
        setError('')
        if (!data.messages.some(m => ['QUEUED', 'SENDING'].includes(m.status))) return
      } catch {
        if (!controller.signal.aborted) setError('Waiting for status. You can close this window and refresh the table.')
      }
      if (!controller.signal.aborted) timer = setTimeout(poll, 1800)
    }
    poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [batch, staff])
  const byId = new Map(messages.map(m => [m.id, m]))
  const finished = messages.filter(m => !['QUEUED', 'SENDING'].includes(m.status))
  const failed = finished.filter(m => m.status === 'FAILED').length
  const unknown = finished.filter(m => m.status === 'UNKNOWN').length
  return (
    <div className="class-link-progress">
      <h3>{finished.length === batch.count ? 'Send results' : 'Sending class details…'}</h3>
      <progress value={finished.length} max={batch.count} />
      <p role="status">{finished.length - failed - unknown} accepted by Meta · {failed} failed · {unknown} unconfirmed · {batch.count - finished.length} pending</p>
      {error && <p role="alert">{error}</p>}
      <ul>{recipients.map(person => {
        const result = byId.get(person.id)
        return <li key={person.id}><span>{person.name} · <UserId code={person.registrationCode} /> · +{person.phone}</span><b>{labels[result?.status || 'QUEUED']}</b>{result?.error && <small>{result.error}</small>}</li>
      })}</ul>
      <p>Closing this window keeps the queue running. Refresh registrations for the latest delivery status.</p>
    </div>
  )
}

export function ClassLinkDialog({ scope, onClose }) {
  const dialog = useRef(null)
  const [data, setData] = useState(null)
  const [details, setDetails] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState(null)
  const [saved, setSaved] = useState(false)
  const setup = scope.setup
  const classId = scope.filters.classId
  const single = Boolean(scope.registrationId)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    const controller = new AbortController()
    const load = setup ? getClassLinkDefaults(classId, controller.signal) : previewClassLinks(scope, controller.signal)
    load.then(result => {
      if (controller.signal.aborted) return
      setData(result)
      setDetails(result.defaults)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => { controller.abort(); element.close() }
  }, [scope, setup, classId])

  const ready = data?.recipients?.filter(person => !person.reason) || []
  const review = data?.details
  const first = ready[0] || data?.recipients?.[0]
  const edit = () => { setData({ ...data, details: null }); setError('') }
  const change = event => {
    setSaved(false)
    setError('')
    setDetails({ ...details, [event.target.name]: event.target.value })
  }

  async function save() {
    if (busy || !dialog.current.querySelector('form').reportValidity()) return
    setBusy(true)
    setError('')
    try {
      const result = await saveClassLinkDefaults(classId, details)
      setDetails(result.defaults)
      setData({ ...data, ...result })
      setSaved(true)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (busy || !data || batch) return
    if (setup) return save()
    setBusy(true)
    setError('')
    try {
      if (!review) {
        setData(await previewClassLinks({ ...scope, details }))
      } else {
        setBatch(await sendClassLinks({ ...scope, details: review, fingerprint: data.fingerprint }))
      }
    } catch (err) {
      if (err.status === 409) edit()
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="class-link-dialog" aria-labelledby="class-link-title" onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <header>
        <span><WhatsAppIcon /></span>
        <div><small>WhatsApp · {setup ? 'Invite settings' : single ? 'Individual' : scope.filters.kind === 'deeksha' ? 'Filtered Deeksha' : 'Filtered class'}</small><h2 id="class-link-title">{data?.title || 'Class details'}</h2></div>
        <button type="button" aria-label="Close" onClick={onClose} disabled={busy}>×</button>
      </header>
      {!data && !error && <p role="status">Loading class details…</p>}
      {batch ? <SendProgress batch={batch} recipients={ready} staff={scope.staff} /> : data && (
        <form id="class-link-form" onSubmit={submit}>
          {!setup && <>
            <details className="class-link-people" open={single || !ready.length}>
              <summary>{single ? first.name : `${ready.length} of ${data.recipients.length} registrations · All matching pages`}</summary>
              <ul>{data.recipients.map(person => (
                <li key={person.id}>
                  <span>#{person.id} · {person.name} · <UserId code={person.registrationCode} /> {person.phone && ` · +${person.phone}`}</span>
                  <b>{person.reason || (person.previous ? labels[person.previous] : 'New')}</b>
                </li>
              ))}</ul>
            </details>
            {!single && <small>One personalized message per eligible registration. Shared numbers may receive multiple messages. Preview excludes matching sends.</small>}
            {single && first.previous && <p className="class-link-note">Previous attempt — {labels[first.previous]}. Sending again may create a duplicate.</p>}
            {!data.configured && <p role="alert">WhatsApp Cloud API is not configured.</p>}
          </>}
          {!review ? (
            <fieldset disabled={busy}>
              <label>Class date<DateInput type="date" name="date" required value={details.date} onChange={change} /></label>
              <label>Start time (IST)<input type="time" name="time" required value={details.time} onChange={change} /></label>
              <label className="class-link-url">Joining link
                <input type="url" name="link" placeholder="Paste a Zoom or Google Meet link" required
                  maxLength={1024} value={details.link} onChange={change} />
              </label>
            </fieldset>
          ) : ready.length ? (
            <div className="class-link-preview">
              <small>English preview · {ready.length > 1 ? 'First recipient' : '1 recipient'}</small>
              <article>
                Hello {first.name},<br /><br />
                Here are the details for your registered class with Brahmam Foundation.<br /><br />
                Class: {data.title}<br />
                Date: {formatIndiaDate(review.date)}<br />
                Time: {new Date(`2000-01-01T${review.time}:00Z`).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })} IST<br />
                Joining link: <a href={review.link} target="_blank" rel="noreferrer">{review.link}</a><br /><br />
                Tap Join or use the link above 10 minutes before the class begins.
              </article>
            </div>
          ) : <p>No new messages to send. Check the skipped registrations above.</p>}
          {!scope.staff && !review && <>
            <small>Save these details for individual and group WhatsApp invites to this class only. Saving sends no messages and leaves Upcoming Classes unchanged.</small>
            {!setup && <button type="button" className="class-link-send class-link-setup" disabled={busy || saved} onClick={save}>
              Save for this class
            </button>}
            {saved ? <p className="class-link-preview" role="status">Invite details saved for this class.</p>
              : data.hasDefaults && !Object.keys(details).some(key => details[key] !== data.defaults[key]) &&
                <small>Using saved invite details.</small>}
          </>}
          {!setup && <p className="class-link-note">
            Template · brahmam_class_join (English)<br />
            WhatsApp sends the direct meeting link shown in the preview. Anyone with the link can use it subject to the meeting host’s settings.
          </p>}
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={review && !batch ? edit : onClose}>{review && !batch ? 'Edit details' : 'Close'}</button>
        {setup && data && <button className="class-link-send" form="class-link-form" type="submit" disabled={busy || saved}>
          {busy ? 'Saving…' : 'Save for this class'}
        </button>}
        {!setup && data && !batch && <button className="class-link-send" form="class-link-form" type="submit" disabled={busy || !ready.length || !data.configured}>
          <WhatsAppIcon />{busy ? 'Please wait…' : review ? `Send ${ready.length} message${ready.length === 1 ? '' : 's'}` : 'Preview message'}
        </button>}
      </footer>
    </dialog>
  )
}
