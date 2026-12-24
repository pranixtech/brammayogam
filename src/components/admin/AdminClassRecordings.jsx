import { useEffect, useState } from 'react'
import { request } from '../../services/apiClient'
import { formatIndiaTime, indiaTimeInput, parseIndiaTime } from '../../utils/indiaTime'
import { formatPaymentAmount } from '../../utils/paymentAmount'

const base = '/api/admin/class-recordings'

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

function AccessSettings({ offer, clockOffset, busy, update, onCopy }) {
  const code = offer?.code.match(/.{4}/g).join('-')
  const [now, setNow] = useState(() => Date.now() + clockOffset)
  const expiresAt = Date.parse(offer?.expiresAt)
  const expired = offer && expiresAt <= now
  useEffect(() => {
    let timer
    function tick() {
      clearTimeout(timer)
      const time = Date.now() + clockOffset
      setNow(time)
      const nextMinute = 60000 - time % 60000
      timer = setTimeout(tick, expiresAt > time ? Math.min(expiresAt - time, nextMinute) : nextMinute)
    }
    timer = setTimeout(tick, 0)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [clockOffset, expiresAt])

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
          {expired && <small>To let first-time buyers in, choose a future expiry and save settings or generate a new code.</small>}
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label className="recordings-field">Catalog category
            <input name="category" maxLength={60} defaultValue={offer?.category || ''} placeholder="General" />
            <small>Use the same category name to group classes. The code works only for this class.</small>
          </label>
          <label className="recordings-field">Code expires (IST)
            <input type="datetime-local" required name="expiresAt" min={indiaTimeInput(now + 60000)} defaultValue={indiaTimeInput(offer?.expiresAt)} />
          </label>
          <p>Each payment unlocks one session. Buyers can purchase more sessions in this class without another code, even after expiry. Purchased videos remain accessible until deleted.</p>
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
    [item.name, item.email, item.phone, item.recordingTitle, item.orderId, item.paymentId].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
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
          <div><strong>{order.name} · #{order.userId}</strong><small>{order.email} {order.phone}</small>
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
      <small>Enter ₹1 or more, or 0 for free access until the class code expires.</small>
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

function RecordingManager({ course, busy, setBusy }) {
  const path = base + '/classes/' + course.id
  const [offer, setOffer] = useState(null)
  const [clockOffset, setClockOffset] = useState(0)
  const [videos, setVideos] = useState([])
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [uploading, setUploading] = useState(false)
  const [deleteAt, setDeleteAt] = useState(null)
  const [schedule, setSchedule] = useState('')
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    request(path, { signal: controller.signal })
      .then((data) => {
        setVideos(data.recordings)
        showSchedule(data.deleteAt)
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

  function showSchedule(date) {
    setDeleteAt(date)
    setSchedule(indiaTimeInput(date))
  }

  function confirmSchedule() {
    const date = parseIndiaTime(schedule)
    if (!schedule || !(date.getTime() > Date.now())) {
      setError('Choose a future date and time. Use Cancel deletion to remove a saved schedule.')
      return false
    }
    return window.confirm('Permanently delete every video in “' + course.title + '” on ' + formatIndiaTime(date) +
      '? All viewers, including buyers, will lose access. Payment records will remain.')
  }

  function saveSchedule(cancel = false) {
    if (!cancel && !confirmSchedule()) return
    save(async () => {
      const data = await request(path + '/schedule', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deleteAt: cancel ? null : parseIndiaTime(schedule).toISOString() }),
      })
      showSchedule(data.deleteAt)
      setMessage(cancel ? 'Playlist deletion cancelled.' : 'Playlist deletion scheduled.')
    })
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

  function upload(event) {
    event.preventDefault()
    const form = event.currentTarget
    const body = new FormData(form)
    if (body.get('video').size > 200 * 1024 * 1024) {
      setMessage('')
      setError('Choose a video up to 200 MB.')
      return
    }
    if (schedule !== indiaTimeInput(deleteAt)) {
      if (!confirmSchedule()) return
      body.set('deleteAt', parseIndiaTime(schedule).toISOString())
    }
    body.set('priceInr', String(priceInPaise(body)))
    setUploading(true)
    save(async () => {
      const { recording, deleteAt: savedDate } = await request(path, { method: 'POST', body })
      showSchedule(savedDate)
      setVideos((items) => [recording, ...items])
      form.reset()
      setMessage('Recording uploaded.')
    })
  }

  function remove(video) {
    if (!window.confirm('Permanently delete this recording from ' + course.title + '?')) return
    save(async () => {
      await request(base + '/' + video.id, { method: 'DELETE' })
      setVideos((items) => items.filter((item) => item.id !== video.id))
      setMessage('Recording deleted.')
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
      {error && <p role="alert">{error}</p>}
      {message && <p className="recordings-success" role="status">{message}</p>}
      <div className="recordings-workspace">
        <div className="recordings-panel">
          <h2>Class videos</h2>
          <p>Upload one video per session and set its price in Indian rupees.</p>
          <section className="recordings-schedule">
            <strong>Automatic playlist deletion</strong>
            <small>{deleteAt ? 'Scheduled for ' + formatIndiaTime(deleteAt) : 'No deletion scheduled'}</small>
            <label className="recordings-field">Delete entire playlist (IST)
              <input type="datetime-local" value={schedule} disabled={busy} onChange={e => setSchedule(e.target.value)} />
            </label>
            <small>Optional. Uploading saves the selected date for all sessions in this class. Deletion permanently ends paid access too. Payment records are kept.</small>
            <button type="button" className="recordings-link" disabled={busy || !schedule} onClick={() => saveSchedule()}>
              {deleteAt ? 'Change date' : 'Save schedule'}
            </button>
            {deleteAt && <button type="button" className="recordings-link" disabled={busy} onClick={() => saveSchedule(true)}>Cancel deletion</button>}
          </section>
          <form onSubmit={upload}>
            <label className="recordings-field">Recording title (optional)
              <input name="title" placeholder="e.g. Day 1 · Morning session" maxLength={160} disabled={busy} />
            </label>
            <label className="recordings-field">Video file
              <input name="video" type="file" accept="video/mp4,video/webm" required disabled={busy} />
              <small>MP4 or WebM · Up to 200 MB per video</small>
            </label>
            <fieldset disabled={busy}><SessionPrice /></fieldset>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>
              {uploading ? 'Uploading…' : 'Upload video'}
            </button>
          </form>
          {videos.map((video) => (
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
              <small>{formatIndiaTime(video.createdAt)}</small>
              <div>
                <button type="button" onClick={() => setPreview(preview === video.id ? null : video.id)}>
                  {preview === video.id ? 'Close preview' : 'Preview'}
                </button>
                <button type="button" disabled={busy} onClick={() => remove(video)}>Delete</button>
              </div>
              {preview === video.id && <video controls playsInline src={base + '/' + video.id + '/video'} aria-label={video.title || course.title} />}
            </div>
          ))}
        </div>
        <AccessSettings key={offer?.code || 'new'} offer={offer} clockOffset={clockOffset} busy={busy} update={update} onCopy={copy} />
      </div>
      <PaymentRecords orders={orders} busy={busy} refresh={() => save(async () => {
        const data = await request(path)
        setOrders(data.orders)
      })} />
    </>
  )
}
