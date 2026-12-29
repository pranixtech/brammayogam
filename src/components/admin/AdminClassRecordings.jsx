import UserId from '../common/UserId'
import DateInput from './DateInput'
import { uploadRecording } from '../../services/recordingUpload'
import { useEffect, useRef, useState } from 'react'
import { request } from '../../services/apiClient'
import { formatIndiaTime, indiaTimeInput, parseIndiaTime } from '../../utils/indiaTime'
import { formatPaymentAmount } from '../../utils/paymentAmount'

const base = '/api/admin/class-recordings'
const coverTypes = ['image/jpeg', 'image/png', 'image/webp']

export function AdminClassRecordings() {
  const [classes, setClasses] = useState(null)
  const [classId, setClassId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request(base, { signal: controller.signal })
      .then((data) => setClasses(data.classes))
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])

  const selected = classes?.find((item) => item.id === classId)
  return (
    <section className="recordings-admin">
      <label className="recordings-field">Choose a class
        <select value={classId} onChange={(event) => setClassId(event.target.value)} disabled={!classes?.length || busy}>
          <option value="">{classes ? classes.length ? 'Select a class…' : 'No classes yet' : 'Loading classes…'}</option>
          {classes?.map((item) => <option key={item.id} value={item.id}>{item.title} · #{item.id}{item.archived ? ' (archived)' : ''}</option>)}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {selected
        ? <RecordingManager key={classId} course={selected} busy={busy} setBusy={setBusy} />
        : <p>Choose a current or archived class to manage recordings, access codes and purchases.</p>}
    </section>
  )
}

function useRecordingClock(clockOffset, expiresAt, videos) {
  const [now, setNow] = useState(() => Date.now() + clockOffset)
  useEffect(() => {
    const deadlines = [expiresAt, ...videos.map(video => video.deleteAt)].map(Date.parse)
    let timer
    function tick() {
      clearTimeout(timer)
      const time = Date.now() + clockOffset
      setNow(time)
      // Keep the code input's minimum current and retire each video at its own deadline.
      let delay = 60000 - time % 60000
      for (const deadline of deadlines) {
        if (deadline > time) delay = Math.min(delay, deadline - time)
      }
      timer = setTimeout(tick, delay)
    }
    timer = setTimeout(tick, 0)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [clockOffset, expiresAt, videos])
  return now
}

function AccessSettings({ offer, now, busy, update, onCopy }) {
  const code = offer?.code.match(/.{4}/g).join('-')
  const expired = offer && Date.parse(offer.expiresAt) <= now

  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const regenerate = event.nativeEvent.submitter?.value === 'rotate'
    if (regenerate && !window.confirm('Replace this code? The old code will stop working. Paid access will continue.')) return
    update({
      category: values.get('category'),
      expiresAt: parseIndiaTime(values.get('expiresAt')).toISOString(), regenerate,
    })
  }

  return (
    <div className="recordings-panel">
      <h2>Class access</h2>
      {code && (
        <div className="recordings-code">
          <small>Class access code</small>
          <strong>{code}</strong>
          <small role="status">{expired ? 'Expired' : 'Expires'} · {formatIndiaTime(offer.expiresAt)}</small>
          {!expired && <button className="recordings-link" type="button" onClick={() => onCopy(code)}>Copy code</button>}
          {expired && <small>To reopen purchases, set a future expiry and save settings or generate a new code.</small>}
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label className="recordings-field">Catalog category
            <input name="category" maxLength={60} defaultValue={offer?.category || ''} placeholder="General" />
            <small>Use the same category name to group classes. The code works only for this class.</small>
          </label>
          <label className="recordings-field">Code expires (IST)
            <DateInput type="datetime-local" required name="expiresAt" min={indiaTimeInput(now + 60000)} defaultValue={indiaTimeInput(offer?.expiresAt)} />
          </label>
          <p>Viewers enter this class code for each new session to see its price. Each payment unlocks one session. Purchased videos remain accessible until deleted, even after the code expires.</p>
          <button className="admin-button admin-button--primary" type="submit">{offer ? 'Save settings' : 'Generate code'}</button>
          {offer && <button type="submit" value="rotate" className="recordings-link">Generate new code</button>}
        </fieldset>
      </form>
    </div>
  )
}

function PaymentRecords({ orders, refresh, busy }) {
  const [search, setSearch] = useState('')
  const results = orders.filter((item) =>
    [item.registrationCode, item.name, item.email, item.phone, item.recordingTitle, item.orderId, item.paymentId].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
  )
  return (
    <section className="recordings-panel recording-orders">
      <h2>Payment records <span>{orders.filter((p) => p.paidAt).length} paid</span></h2>
      <button type="button" disabled={busy} className="recordings-link" onClick={refresh}>Refresh payments</button>
      {orders.length > 0 && <label className="recordings-field">Find a payment
        <input type="search" placeholder="Name, session, email, phone or ID" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>}
      {!results.length && <p>{orders.length ? 'No matching payments.' : 'No orders for this class yet.'}</p>}
      {results.map((order) => (
        <div key={order.orderId} className="recording-order">
          <div><strong>{order.name}</strong><UserId code={order.registrationCode} /><small>{order.email} {order.phone}</small>
            <small>{order.recordingTitle || (order.recordingId ? 'Session #' + order.recordingId : 'Legacy class purchase')}</small></div>
          <div><strong className={order.paidAt ? 'recordings-success' : ''}>{order.paidAt ? 'Paid' : 'Pending'} · {formatPaymentAmount(order.feeAmount ?? order.amount / 100, order.currency)}</strong>
            <small>{formatIndiaTime(order.paidAt || order.createdAt)}</small></div>
          <div><small>Order · {order.orderId}</small>{order.paymentId && <small>Payment · {order.paymentId}</small>}</div>
        </div>
      ))}
    </section>
  )
}

function SessionPrice({ video }) {
  return (
    <label className="recordings-field">Session price (INR)
      <input
        name="priceInr" type="number" min="0" max="1000000" step="0.01" required
        defaultValue={video?.priceInr == null ? '' : video.priceInr / 100}
        onInput={({ currentTarget: input }) => {
          const amount = input.valueAsNumber
          input.setCustomValidity(amount > 0 && amount < 1 ? 'Enter at least ₹1 or 0 for free access.' : '')
        }}
      />
      <small>Enter ₹1 or more, or 0 for free access while the class code and video are available.</small>
    </label>
  )
}

function priceInPaise(data) {
  return Math.round(Number(data.get('priceInr')) * 100)
}

function sessionPrice(video) {
  if (video.priceInr == null) return 'Price required'
  return video.priceInr === 0 ? 'Free' : formatPaymentAmount(video.priceInr / 100, 'INR')
}

function DeleteRecordingDialog({ course, video, busy, error, onCancel, onDelete }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  return (
    <dialog ref={dialog} className="recordings-panel recording-dialog" aria-labelledby="delete-recording-title"
      aria-describedby="delete-recording-summary delete-recording-warning"
      onCancel={event => { event.preventDefault(); if (!busy) onCancel() }}>
      <h2 id="delete-recording-title">Delete this video?</h2>
      <div className="recording-delete-summary" id="delete-recording-summary">
        <strong>{video.title || 'Untitled video'}</strong>
        <small>{course.title} · Video #{video.id}</small>
        <small>Uploaded · <time dateTime={video.createdAt}>{formatIndiaTime(video.createdAt)}</time></small>
      </div>
      <p id="delete-recording-warning">
        Everyone, including buyers, will lose access to this video. Other videos and payment records will stay in place.
        This action cannot be undone.
      </p>
      {error && <p role="alert">{error}</p>}
      <div className="recording-delete-actions">
        <button type="button" className="admin-button admin-button--quiet" disabled={busy} onClick={onCancel}>Cancel</button>
        <button type="button" className="admin-button" disabled={busy} onClick={() => onDelete(video)}>
          {busy ? 'Deleting…' : 'Delete permanently'}
        </button>
      </div>
    </dialog>
  )
}

function ViewerSearch({ busy, onSelect }) {
  const [query, setQuery] = useState('')
  const [matches, setMatches] = useState(null)
  const search = query.trim()

  useEffect(() => {
    if (!search) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await request(base + '/viewers', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ search }), signal: controller.signal,
        })
        if (!controller.signal.aborted) setMatches({ search, viewers: data.viewers })
      } catch (error) {
        if (!controller.signal.aborted) setMatches({ search, error: error.message })
      }
    }, 250)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [search])

  const current = matches?.search === search ? matches : null
  const viewers = current?.viewers ?? []
  return (
    <div className="recording-viewers">
      <label className="recordings-field">Registered viewer
        <input type="search" placeholder="Search by user ID, name or email" maxLength={320} autoComplete="off"
          disabled={busy} value={query} onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') event.preventDefault()
            if (event.key === 'ArrowDown' && viewers.length) {
              event.preventDefault()
              event.currentTarget.closest('.recording-viewers').querySelector('button').focus()
            }
          }} />
      </label>
      <small role="status">
        {!search ? 'Only active accounts linked to Google are listed.'
          : !current ? 'Searching…' : current.error || (viewers.length
            ? 'Select a viewer to review access.' : 'No matching viewer. Check the spelling or ask them to sign in with Google.')}
      </small>
      {viewers.length > 0 && (
        <div className="recording-viewer-results">
          {viewers.map(account => (
            <button key={account.id} type="button" disabled={busy} onClick={() => onSelect(account)}
              onKeyDown={event => {
                const button = event.currentTarget
                if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                  event.preventDefault()
                  if (event.key === 'ArrowDown') button.nextElementSibling?.focus()
                  else (button.previousElementSibling || button.closest('.recording-viewers').querySelector('input')).focus()
                }
              }}>
              <strong>{account.name}</strong> <UserId code={account.registrationCode} />
              <span>{account.email}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function RecordingGrantDialog({ course, video, path, onClose }) {
  const dialog = useRef(null)
  const [viewer, setViewer] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [result, setResult] = useState('')
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])

  async function checkOrGrant(account) {
    if (busy || result) return
    setBusy(true)
    setError('')
    try {
      const url = path + '/sessions/' + video.id + '/grant'
      const data = await request(viewer ? url : url + '/preview', {
        method: viewer ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: account.email, userId: account.id }),
      })
      setViewer(data.viewer)
      if (data.alreadyAllowed) setResult('This viewer already has access.')
      else if (viewer) setResult('Access granted. The viewer can open this video in Class Recordings.')
    } catch (err) {
      setError(err.message)
      setViewer(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <dialog ref={dialog} className="recordings-panel recording-dialog recording-grant" aria-labelledby="grant-title"
      onCancel={event => { event.preventDefault(); if (!busy) onClose() }}>
      <h2 id="grant-title">Give recording access</h2>
      <div className="recording-delete-summary">
        <strong>{video.title || 'Untitled video'}</strong>
        <small>{course.title} · Video #{video.id}</small>
        {video.deleteAt && <small>Viewing ends · {formatIndiaTime(video.deleteAt)}</small>}
      </div>
      <form onSubmit={event => { event.preventDefault(); if (viewer) checkOrGrant(viewer) }}>
        {viewer ? (
          <div><strong>{viewer.name}</strong> <UserId code={viewer.registrationCode} /><br />{viewer.email}</div>
        ) : (
          <ViewerSearch busy={busy} onSelect={checkOrGrant} />
        )}
        {result ? <p role="status" className="recordings-success">{result}</p>
          : <p>Verify payment before granting access. Only this video will open without a code or another payment. Payment records stay unchanged.</p>}
        {busy && !viewer && <p role="status">Checking access…</p>}
        {error && <p role="alert">{error}</p>}
        <div className="recording-file-actions">
          <button type="button" disabled={busy} className="recordings-link" onClick={onClose}>{result ? 'Close' : 'Cancel'}</button>
          {viewer && !result && <button type="button" className="recordings-link" disabled={busy} onClick={() => setViewer(null)}>Change viewer</button>}
          {viewer && !result && <button type="submit" disabled={busy} className="admin-button admin-button--primary">
            {busy ? 'Please wait…' : 'Confirm access'}
          </button>}
        </div>
      </form>
    </dialog>
  )
}

function RecordingManager({ course, busy, setBusy }) {
  const path = base + '/classes/' + course.id
  const [offer, setOffer] = useState(null)
  const [clockOffset, setClockOffset] = useState(0)
  const [videos, setVideos] = useState([])
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState(0)
  const [uploading, setUploading] = useState(false)
  const coverInput = useRef(null)
  const [cover, setCover] = useState(null)
  const [preview, setPreview] = useState(null)
  const [grantVideo, setGrantVideo] = useState(null)
  const [deleting, setDeleting] = useState(null)
  const now = useRecordingClock(clockOffset, offer?.expiresAt, videos)

  useEffect(() => () => {
    if (cover?.url) URL.revokeObjectURL(cover.url)
  }, [cover])

  useEffect(() => {
    const controller = new AbortController()
    request(path, { signal: controller.signal })
      .then((data) => {
        setVideos(data.recordings)
        setClockOffset(data.serverNow ? data.serverNow - Date.now() : 0)
        setOffer(data.offer)
        setOrders(data.orders)
      })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [path])

  async function save(action) {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
      setUploading(false)
    }
  }

  function changePrice(event, video) {
    event.preventDefault()
    const body = JSON.stringify({ priceInr: priceInPaise(new FormData(event.currentTarget)) })
    const panel = event.currentTarget.closest('details')
    save(async () => {
      const { recording } = await request(path + '/sessions/' + video.id + '/price', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body,
      })
      setVideos(items => items.map(item => item.id === video.id ? recording : item))
      panel.open = false
      setMessage('Session price saved.')
    })
  }

  function rejectCover() {
    const error = 'Choose a valid JPG, PNG or WebP image up to 5 MB.'
    coverInput.current.setCustomValidity(error)
    setCover({ error })
  }

  function selectCover(file) {
    if (file && (!file.size || file.size > 5 * 1024 * 1024 || !coverTypes.includes(file.type))) return rejectCover()
    coverInput.current.setCustomValidity('')
    setCover(file ? { url: URL.createObjectURL(file) } : null)
  }

  function clearCover() {
    coverInput.current.value = ''
    selectCover(null)
    coverInput.current.focus()
  }

  function upload(event) {
    event.preventDefault()
    const form = event.currentTarget
    const body = new FormData(form)
    setProgress(0)
    if (!body.get('cover').name) body.delete('cover')
    body.set('priceInr', String(priceInPaise(body)))
    setUploading(true)
    save(async () => {
      const { recording } = await uploadRecording(path, body, setProgress)
      setVideos((items) => [recording, ...items])
      form.reset()
      setCover(null)
      setMessage('Recording uploaded.')
    })
  }

  function remove(video) {
    save(async () => {
      try {
        await request(base + '/' + video.id, { method: 'DELETE' })
        setMessage('Deleted video #' + video.id + (video.title ? ' · ' + video.title : ''))
      } catch (err) {
        // The seven-day deadline may have passed while the confirmation was open.
        if (err.status !== 404) throw err
        setMessage('Video #' + video.id + ' was already removed.')
      }
      setDeleting(null)
      setPreview(current => current === video.id ? null : current)
      setVideos((items) => items.filter((item) => item.id !== video.id))
    })
  }

  if (!orders) return error ? <p role="alert">{error}</p> : <p role="status">Loading class…</p>

  function update(values) {
    save(async () => {
      const data = await request(path + '/access', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values),
      })
      setClockOffset(data.serverNow ? data.serverNow - Date.now() : 0)
      setOffer(data.offer)
      setMessage('Class access saved. Code expires ' + formatIndiaTime(data.offer.expiresAt) + '.')
    })
  }

  function copy(code) {
    save(async () => {
      await navigator.clipboard.writeText(code)
      setMessage('Access code copied.')
    })
  }

  return (
    <>
      {error && !deleting && <p role="alert">{error}</p>}
      {message && <p className="recordings-success" role="status">{message}</p>}
      {deleting && (
        <DeleteRecordingDialog course={course} video={deleting} busy={busy} error={error}
          onCancel={() => { setDeleting(null); setError('') }} onDelete={remove} />
      )}
      {grantVideo && <RecordingGrantDialog course={course} video={grantVideo} path={path} onClose={() => setGrantVideo(null)} />}
      <div className="recordings-workspace">
        <div className="recordings-panel">
          <h2>Class videos</h2>
          <p>Upload one video per session and set its price in Indian rupees.</p>
          <div className="recordings-retention">
            <strong>Automatic deletion after 7 days</strong>
            <small>Each new video is deleted 7 days after upload. Viewing ends for everyone, including buyers. Payment records are kept.</small>
          </div>
          <form onSubmit={upload}>
            <label className="recordings-field">Recording title (optional)
              <input name="title" placeholder="e.g. Day 1 · Morning session" maxLength={160} disabled={busy} />
            </label>
            <label className="recordings-field">Video file
              <input name="video" type="file" accept=".mp4,.webm,video/mp4,video/webm" required disabled={busy} />
              <small>MP4 or WebM · Up to 2 GB per video · Keep this page open until the upload finishes.</small>
            </label>
            <label className="recordings-field">Cover image (optional)
              <input ref={coverInput} name="cover" type="file" accept={coverTypes.join(',')} disabled={busy}
                onChange={event => selectCover(event.target.files[0])} />
              <small>JPG, PNG or WebP · Up to 5 MB · 16:9 recommended. Leave blank to use the class image.</small>
            </label>
            {cover && (
              <div className="recording-cover-preview">
                {cover.error ? <small role="alert">{cover.error}</small>
                  : <img key={cover.url} src={cover.url} alt="Recording cover preview" onError={rejectCover} />}
                <button type="button" className="recordings-link" onClick={clearCover} disabled={busy}>Remove cover</button>
              </div>
            )}
            <fieldset disabled={busy}><SessionPrice /></fieldset>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>
              {uploading ? (progress === 100 ? 'Checking video…' : 'Uploading ' + progress + '%') : 'Upload video'}
            </button>
          </form>
          {videos.filter(video => !video.deleteAt || Date.parse(video.deleteAt) > now).map((video) => (
            <div className="recordings-file" key={video.id}>
              <strong>{video.title || 'Session #' + video.id}</strong>
              <details>
                <summary>{sessionPrice(video)} · Edit price</summary>
                <form onSubmit={event => changePrice(event, video)}>
                  <fieldset disabled={busy}>
                    <SessionPrice video={video} />
                    <button type="submit">Save session price</button>
                  </fieldset>
                </form>
              </details>
              <small>Uploaded · <time dateTime={video.createdAt}>{formatIndiaTime(video.createdAt)}</time></small>
              {video.deleteAt && (
                <small className="recording-deadline">Auto-deletes · <time dateTime={video.deleteAt}>{formatIndiaTime(video.deleteAt)}</time></small>
              )}
              <div className="recording-file-actions">
                <button type="button" onClick={() => setPreview(preview === video.id ? null : video.id)}>
                  {preview === video.id ? 'Close preview' : 'Preview'}
                </button>
                <button type="button" disabled={busy} aria-haspopup="dialog" onClick={() => setGrantVideo(video)}>Give access</button>
                <button type="button" className="recording-file-delete" disabled={busy} aria-haspopup="dialog"
                  aria-label={'Delete video #' + video.id + (video.title ? ' · ' + video.title : '')}
                  onClick={() => { setError(''); setMessage(''); setDeleting(video) }}>
                  <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none"
                    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7" />
                  </svg>
                  Delete video
                </button>
              </div>
              {preview === video.id && <video controls playsInline poster={video.coverUrl || undefined} src={base + '/' + video.id + '/video'} aria-label={video.title || course.title} />}
            </div>
          ))}
        </div>
        <AccessSettings key={offer?.code || 'new'} offer={offer} now={now} busy={busy} update={update} onCopy={copy} />
      </div>
      <PaymentRecords orders={orders} busy={busy} refresh={() => save(async () => {
        const data = await request(path)
        setOrders(data.orders)
      })} />
    </>
  )
}
