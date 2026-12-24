import { useEffect, useRef, useState } from 'react'
import { getClassLinkBatch, previewClassLinks, sendClassLinks } from '../../services/submissionsApi'
import { formatIndiaTime } from '../../utils/indiaTime'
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

function SendProgress({ batch, recipients }) {
  const [messages, setMessages] = useState([])
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    let timer
    async function poll() {
      try {
        const data = await getClassLinkBatch(batch.batchId, controller.signal)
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
  }, [batch])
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
        return <li key={person.id}><span>{person.name} · +{person.phone}</span><b>{labels[result?.status || 'QUEUED']}</b>{result?.error && <small>{result.error}</small>}</li>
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
  const single = Boolean(scope.registrationId)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    const controller = new AbortController()
    previewClassLinks(scope, controller.signal).then(result => {
      setData(result)
      setDetails(result.defaults)
    }).catch(err => { if (!controller.signal.aborted) setError(err.message) })
    return () => { controller.abort(); element.close() }
  }, [scope])

  const ready = data?.recipients.filter(person => !person.reason) || []
  const review = data?.details
  const first = ready[0] || data?.recipients[0]
  const edit = () => { setData({ ...data, details: null }); setError('') }
  const change = event => setDetails({ ...details, [event.target.name]: event.target.value })

  async function submit(event) {
    event.preventDefault()
    if (busy || !data || batch) return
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
        <div><small>WhatsApp · {single ? 'Individual' : 'Filtered class'}</small><h2 id="class-link-title">{data?.title || 'Class details'}</h2></div>
        <button type="button" aria-label="Close" onClick={onClose} disabled={busy}>×</button>
      </header>
      {!data && !error && <p role="status">Checking registrations…</p>}
      {batch ? <SendProgress batch={batch} recipients={ready} /> : data && (
        <form id="class-link-form" onSubmit={submit}>
          <details className="class-link-people" open={single || !ready.length}>
            <summary>{single ? first.name : `${ready.length} of ${data.recipients.length} registrations · All matching pages`}</summary>
            <ul>{data.recipients.map(person => (
              <li key={person.id}>
                <span>#{person.id} · {person.name} {person.phone && ` · +${person.phone}`}</span>
                <b>{person.reason || (person.previous ? labels[person.previous] : 'New')}</b>
              </li>
            ))}</ul>
          </details>
          {!single && <small>One personalized message per eligible registration. Shared numbers may receive multiple messages. Preview excludes matching sends.</small>}
          {single && first.previous && <p className="class-link-note">Previous attempt — {labels[first.previous]}. Sending again may create a duplicate.</p>}
          {!data.configured && <p role="alert">WhatsApp Cloud API is not configured.</p>}
          {!review ? (
            <fieldset disabled={busy}>
              <label>Class date<input type="date" name="date" required value={details.date} onChange={change} /></label>
              <label>Start time (IST)<input type="time" name="time" required value={details.time} onChange={change} /></label>
              <label className="class-link-url">Joining link<input readOnly={details.showJoinButton} type="url" name="link" placeholder="Zoom or Google Meet URL" maxLength={1024} required value={details.link} onChange={change} /></label>
              <label className="class-link-toggle">
                <input type="checkbox" checked={details.showJoinButton} disabled={!data.savedLink}
                  onChange={event => setDetails({ ...details, showJoinButton: event.target.checked, link: event.target.checked ? data.savedLink : details.link })} />
                Show Join Button
              </label>
            </fieldset>
          ) : ready.length ? (
            <div className="class-link-preview">
              <small>English preview · {ready.length > 1 ? 'First recipient' : '1 recipient'}</small>
              <article>
                Hello {first.name},<br /><br />
                Here are the details for your registered class with Brahmam Foundation.<br /><br />
                Class: {data.title}<br />
                Date: {review.date.split('-').reverse().join('-')}<br />
                Time: {new Date(`2000-01-01T${review.time}:00Z`).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' })} IST<br />
                Joining link: <a href={review.link} target="_blank" rel="noreferrer">{review.showJoinButton ? 'Personal invitation link' : review.link}</a><br /><br />
                {review.showJoinButton ? 'Tap Join or use the link above 10 minutes before the class begins.' : 'Please join 10 minutes before the class begins. We look forward to seeing you.'}
                {review.showJoinButton && <a className="class-link-join" href={review.link} target="_blank" rel="noreferrer">↗ Join</a>}
              </article>
            </div>
          ) : <p>No new messages to send. Check the skipped registrations above.</p>}
          <p className="class-link-note">
            {details.showJoinButton
              ? 'The message link and Join button open the latest link from Upcoming Classes. Each invitation expires 24 hours after class starts.'
              : 'The message includes the joining URL in the body only.'}
            {!data.savedLink && ' Save a meeting link in Upcoming Classes to enable the Join button.'}
          </p>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      <footer>
        <button type="button" disabled={busy} onClick={review && !batch ? edit : onClose}>{review && !batch ? 'Edit details' : 'Close'}</button>
        {data && !batch && <button className="class-link-send" form="class-link-form" type="submit" disabled={busy || !ready.length || !data.configured}>
          <WhatsAppIcon />{busy ? 'Please wait…' : review ? `Send ${ready.length} message${ready.length === 1 ? '' : 's'}` : 'Preview message'}
        </button>}
      </footer>
    </dialog>
  )
}
