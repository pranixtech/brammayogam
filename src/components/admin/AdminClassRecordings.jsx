import { useEffect, useState } from 'react'
import { request } from '../../services/apiClient'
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

function localDate(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

function AccessSettings({ offer, busy, update, onCopy }) {
  const [free, setFree] = useState(offer?.priceInr === 0)
  const code = offer?.code.match(/.{4}/g).join('-')
  const [now, setNow] = useState(Date.now)
  const expired = offer && Date.parse(offer.expiresAt) <= now
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 10000)
    return () => clearInterval(timer)
  }, [])

  function submit(event) {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    const regenerate = event.nativeEvent.submitter?.value === 'rotate'
    if (regenerate && !window.confirm('Replace this code? The old code will stop working. Paid access will continue.')) return
    update({
      category: values.get('category'),
      priceInr: free ? 0 : Math.round(Number(values.get('priceInr')) * 100),
      priceUsd: !free && values.get('priceUsd') ? Math.round(Number(values.get('priceUsd')) * 100) : null,
      expiresAt: new Date(values.get('expiresAt')).toISOString(), regenerate,
    })
  }

  return (
    <div className="recordings-panel">
      <h2>Class access</h2>
      {code && (
        <div className="recordings-code">
          <small>{expired ? 'Expired' : 'Current class code'}</small>
          <strong>{code}</strong>
          <button className="recordings-link" type="button" onClick={() => onCopy(code)}>Copy code</button>
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <label className="recordings-field">Catalog category
            <input name="category" maxLength={60} defaultValue={offer?.category || ''} placeholder="General" />
            <small>Use the same category name to group classes. Each class has its own code and purchase.</small>
          </label>
          <label className="recordings-field">Code expires ({Intl.DateTimeFormat().resolvedOptions().timeZone})
            <input type="datetime-local" required name="expiresAt" defaultValue={localDate(offer?.expiresAt)} />
          </label>
          <label className="recordings-field">Access type
            <select value={free ? 'free' : 'paid'} onChange={(event) => setFree(event.target.value === 'free')}>
              <option value="paid">One-time purchase · Razorpay</option>
              <option value="free">Free until code expires</option>
            </select>
          </label>
          {!free && <div className="recordings-prices">
            <label className="recordings-field">Price (INR)
              <input name="priceInr" type="number" min="1" max="1000000" step="0.01" required defaultValue={offer?.priceInr ? offer.priceInr / 100 : ''} />
            </label>
            <label className="recordings-field">USD (optional)
              <input name="priceUsd" type="number" min="1" max="1000000" step="0.01" defaultValue={offer?.priceUsd ? offer.priceUsd / 100 : ''} />
            </label>
          </div>}
          <p>One code covers all videos in this class. Paid viewers keep access after expiry through My purchases.</p>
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
    [item.name, item.email, item.phone, item.orderId, item.paymentId].join(' ').toLowerCase().includes(search.toLowerCase().trim()),
  )
  return (
    <section className="recordings-panel recording-orders">
      <h2>Payment records <span>{orders.filter((p) => p.paidAt).length} paid</span></h2>
      <button type="button" disabled={busy} className="recordings-link" onClick={refresh}>Refresh payments</button>
      {orders.length > 0 && <label className="recordings-field">Find a payment
        <input type="search" placeholder="Name, phone, email, payment or order ID" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>}
      {!results.length && <p>{orders.length ? 'No matching payments.' : 'No orders for this class yet.'}</p>}
      {results.map((order) => (
        <div key={order.orderId} className="recording-order">
          <div><strong>{order.name} · #{order.userId}</strong><small>{order.email} {order.phone}</small></div>
          <div><strong className={order.paidAt ? 'recordings-success' : ''}>{order.paidAt ? 'Paid' : 'Pending'} · {formatPaymentAmount(order.amount / 100, order.currency)}</strong>
            <small>{new Date(order.paidAt || order.createdAt).toLocaleString('en-IN')}</small></div>
          <div><small>Order · {order.orderId}</small>{order.paymentId && <small>Payment · {order.paymentId}</small>}</div>
        </div>
      ))}
    </section>
  )
}

function RecordingManager({ course, busy, setBusy }) {
  const path = base + '/classes/' + course.id
  const [offer, setOffer] = useState(null)
  const [videos, setVideos] = useState([])
  const [orders, setOrders] = useState(null)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    request(path, { signal: controller.signal })
      .then((data) => {
        setVideos(data.recordings)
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

  function upload(event) {
    event.preventDefault()
    const form = event.currentTarget
    const body = new FormData(form)
    if (body.get('video').size > 200 * 1024 * 1024) {
      setMessage('')
      setError('Choose a video up to 200 MB.')
      return
    }
    setUploading(true)
    save(async () => {
      const { recording } = await request(path, { method: 'POST', body })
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
      setOffer(data.offer)
      setMessage('Class access saved.')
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
          <p>Video titles appear in the public catalog. Playback is restricted to this class.</p>
          <form onSubmit={upload}>
            <label className="recordings-field">Recording title (optional)
              <input name="title" placeholder="e.g. Day 1 · Morning session" maxLength={160} disabled={busy} />
            </label>
            <label className="recordings-field">Video file
              <input name="video" type="file" accept="video/mp4,video/webm" required disabled={busy} />
              <small>MP4 or WebM · Up to 200 MB per video</small>
            </label>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>
              {uploading ? 'Uploading…' : 'Upload video'}
            </button>
          </form>
          {videos.map((video) => (
            <div className="recordings-file" key={video.id}>
              <strong>{video.title || course.title}</strong>
              <small>{new Date(video.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small>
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
        <AccessSettings key={offer?.code || 'new'} offer={offer} busy={busy} update={update} onCopy={copy} />
      </div>
      <PaymentRecords orders={orders} busy={busy} refresh={() => save(async () => {
        const data = await request(path)
        setOrders(data.orders)
      })} />
    </>
  )
}
