import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { RegistrationPrice } from '../components/payments/RegistrationPrice'
import { useRegistrationPrice } from '../components/payments/useRegistrationPrice'
import { useRecordingProgress } from '../utils/recordingProgress'
import { PaymentMethods } from '../components/payments/PaymentMethods'
import { RecordingCatalog, ViewingDeadline } from '../components/RecordingCatalog'
import { useLanguage } from '../i18n/useLanguage'
import { request } from '../services/apiClient'
import { loadRazorpayCheckout, openRazorpayCheckout } from '../services/razorpayCheckout'
import { formatPaymentAmount } from '../utils/paymentAmount'

const api = '/api/class-recordings'
const root = '/class-recordings'
const purchases = root + '?view=purchases'
const sessionLink = (item) => '?classId=' + encodeURIComponent(item.classId) + '&recordingId=' + encodeURIComponent(item.recordingId)
const sessionTitle = (item, t) => item.recordingTitle || (item.recordingId ? t('recordings.video') + ' #' + item.recordingId : t('recordings.legacy'))
const purchaseLink = (orderId) => root + '?purchase=' + encodeURIComponent(orderId)

function post(endpoint, data) {
  return request(api + endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
}

export function ClassRecordingsPage() {
  const { t } = useLanguage()
  const [params] = useSearchParams()
  const purchase = params.get('purchase')
  const classId = params.get('classId')
  const history = params.get('view') === 'purchases'
  const recordingId = params.get('recordingId')
  const open = history || purchase || (classId && recordingId)
  const [selected, setSelected] = useState(null)
  return (
    <section className="recordings-page" aria-labelledby="recordings-heading">
      <h1 id="recordings-heading">{t('navigation.recordings')}</h1>
      {open ? (
        <>
          <nav className="recordings-links">
            <Link to={root}>← {t('recordings.catalog')}</Link>
            {!history && <Link to={purchases}>{t('recordings.purchases')}</Link>}
          </nav>
          <MemberView key={params.toString()} history={history} purchase={purchase} classId={classId} recordingId={recordingId} />
        </>
      ) : (
        <>
          <RecordingCatalog onSelect={setSelected} />
          {selected && <CodeForm course={selected} onClose={() => setSelected(null)} />}
        </>
      )}
    </section>
  )
}

function CodeForm({ course, onClose }) {
  const { t, language } = useLanguage()
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function enter(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await post('/access', { classId: course.classId, code: new FormData(event.currentTarget).get('code') })
      onClose()
      navigate(root + sessionLink(course))
    } catch (err) {
      setError(err.status === 400 ? t('recordings.invalid') : err.message)
      setBusy(false)
    }
  }
  return (
    <dialog className="recordings-panel recordings-gate recording-dialog" ref={dialog}
      aria-labelledby="recording-code-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
      <h2 id="recording-code-title">{language === 'ta' && course.classTitleTa ? course.classTitleTa : course.classTitle}</h2>
      <strong>{sessionTitle(course, t)}</strong>
      <ViewingDeadline date={course.deleteAt} />
      {!course.viewer && course.priceInr > 0 && (
        <p><Link to={'/login?returnTo=' + encodeURIComponent(root + sessionLink(course))}>{t('recordings.buyerLogin')} →</Link></p>
      )}
      {!course.available && (
        <p className="recording-renewal">
          {t('recordings.needsCode')}{' '}
          <a target="_blank" rel="noreferrer" href={'https://wa.me/919514313331?text=' +
            encodeURIComponent(t('recordings.requestMessage') + ' ' + course.classTitle + ' · ' + sessionTitle(course, t))}>
            {t('recordings.requestCode')} ↗
          </a>
        </p>
      )}
      <form onSubmit={enter}>
        <label className="recordings-field">{t('recordings.enter')}
          <input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={32}
            required placeholder="XXXX-XXXX-XXXX-XXXX" />
        </label>
        <p>{t('recordings.intro')}</p>
        {error && <p role="alert">{error}</p>}
        <button className="recordings-cta" type="submit" disabled={busy}>{busy ? t('recordings.loading') : t('recordings.continue')}</button>
      </form>
      <button type="button" className="recordings-link" disabled={busy} onClick={onClose}>{t('recordings.cancel')}</button>
    </dialog>
  )
}

function MemberView({ history, purchase, classId, recordingId }) {
  const { language, t } = useLanguage()
  const navigate = useNavigate()
  const [data, setData] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState('')
  const title = (item) => language === 'ta' && item.classTitleTa ? item.classTitleTa : item.classTitle
  const query = purchase ? '?purchase=' + encodeURIComponent(purchase) : sessionLink({ classId, recordingId })

  useEffect(() => {
    const controller = new AbortController()
    request(api + (history ? '/purchases' : query), { signal: controller.signal })
      .then(setData)
      .catch((err) => {
        if (controller.signal.aborted) return
        if (err.status === 401) {
          const destination = history ? purchases : root + query
          navigate('/login?returnTo=' + encodeURIComponent(destination), { replace: true })
        } else setError(err.status === 403 && !err.code ? t('recordings.invalid') : err.message)
      })
    return () => controller.abort()
  }, [history, navigate, query, t])

  const course = data?.course
  const price = useRegistrationPrice(data?.recordings?.length === 0 ? course?.country : '', (course?.priceInr ?? 0) / 100)
  async function pay(orderId) {
    setBusy(true)
    setError('')
    try {
      let confirmation = { orderId }
      if (!orderId) {
        await loadRazorpayCheckout()
        const order = await post('/order', {
          classId: course.classId, recordingId: course.recordingId, deleteAt: course.deleteAt,
          ...price.orderFields, amount: price.orderFields.expectedAmount,
        })
        if (order.paid) {
          navigate(purchaseLink(order.orderId), { replace: true })
          return
        }
        setPending(order.orderId)
        const payment = await openRazorpayCheckout(order, sessionTitle(course, t), t('recordings.cancelled'))
        confirmation = {
          orderId: order.orderId, paymentId: payment.razorpay_payment_id, signature: payment.razorpay_signature,
        }
      }
      const result = await post('/confirm', confirmation)
      if (result.paid) navigate(purchaseLink(confirmation.orderId), { replace: true })
      else setError(t('recordings.unpaid'))
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  if (!data) return error ? <p role="alert">{error}</p> : <p role="status">{t('recordings.loading')}</p>
  if (history) return (
    <section className="recordings-panel recording-orders">
      <h2>{t('recordings.purchases')}</h2>
      {!data.orders.length && <p>{t('recordings.noOrders')}</p>}
      {error && <p role="alert">{error}</p>}
      {data.orders.map((order) => (
        <div key={order.orderId} className="recording-order">
          <div><strong>{sessionTitle(order, t)}</strong><small>{title(order)}</small>
            {order.available && <ViewingDeadline date={order.deleteAt} />}
            <small>{order.orderId}</small><small>{order.paymentId}</small></div>
          <div><strong>{formatPaymentAmount(order.feeAmount ?? order.amount / 100, order.currency)} · {t(order.paidAt ? 'recordings.paid' : 'recordings.pending')}</strong>
            <small>{new Date(order.paidAt || order.createdAt).toLocaleString(language === 'ta' ? 'ta-IN' : 'en-IN')}</small></div>
          {order.paidAt ? (order.available ? <Link to={purchaseLink(order.orderId)}>{t('recordings.watch')} →</Link>
            : <small>{t('recordings.removed')}</small>)
            : <button type="button" className="recordings-link" disabled={busy} onClick={() => pay(order.orderId)}>{t('recordings.check')}</button>}
        </div>
      ))}
    </section>
  )
  if (data.recordings.length) return <Player videos={data.recordings} viewer={data.viewer} name={title(course)} deleteAt={course.deleteAt} />
  const lastOrder = pending || course.orderId
  return (
    <section className="recordings-panel recordings-gate">
      <p className="recordings-caption">{title(course)}</p>
      <h2>{sessionTitle(course, t)}</h2>
      <ViewingDeadline date={course.deleteAt} />
      <p>{t('recordings.ownership')}</p>
      {course.returningBuyer ? <small className="recording-card__owned">{t('recordings.returning')}</small> : (
        <small>{t('recordings.expires')} · {new Date(course.expiresAt).toLocaleString(language === 'ta' ? 'ta-IN' : 'en-IN')}</small>
      )}
      <fieldset disabled={busy}>
        <RegistrationPrice price={price} disabled={busy} />
        {error && <p role="alert">{error}</p>}
        <button type="button" className="recordings-cta" disabled={price.loading} onClick={() => pay()}>
          {busy ? t('recordings.processing') : t('recordings.buy') + ' · ' + price.label}
        </button>
        <PaymentMethods currency={price.currency} />
        {lastOrder && <button type="button" className="recordings-link" onClick={() => pay(lastOrder)}>{t('recordings.check')}</button>}
      </fieldset>
    </section>
  )
}

function Player({ videos, name, viewer, deleteAt }) {
  const { t, language } = useLanguage()
  const [selected, setSelected] = useState(0)
  const [playbackError, setPlaybackError] = useState(false)
  const current = videos[selected]
  const videoRef = useRecordingProgress(viewer, current.id)
  const date = (video) => new Date(video.createdAt).toLocaleDateString(language === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'medium' })
  return (
    <div className="recordings-library">
      <article className="recordings-panel recordings-player">
        <div className="recordings-screen" onContextMenu={(event) => event.preventDefault()}>
          <video key={current.id} ref={videoRef} src={api + '/' + current.id + '/video'} controls playsInline
            controlsList="nodownload noremoteplayback nofullscreen" disablePictureInPicture disableRemotePlayback preload="metadata"
            aria-label={current.title || name} onError={() => setPlaybackError(true)} />
          <span aria-hidden="true">Brahmam Foundation · #{viewer}</span>
          {document.fullscreenEnabled && <button type="button" aria-label={t('recordings.fullscreen')} onClick={(event) => {
            if (document.fullscreenElement) document.exitFullscreen()
            else event.currentTarget.parentElement.requestFullscreen()
          }}>⛶</button>}
        </div>
        {playbackError && <p role="alert">{t('recordings.playbackError')}</p>}
        <div>
          <p className="recordings-caption">{name}</p>
          <h2>{current.title || t('recordings.video') + ' #' + current.id}</h2>
          <ViewingDeadline date={deleteAt} />
          <small>{t('recordings.added')} · {date(current)}</small>
        </div>
      </article>
      {videos.length > 1 && (
        <div className="recordings-panel recordings-playlist">
          {videos.map((video, index) => (
            <button key={video.id} type="button" aria-pressed={index === selected}
              onClick={() => { if (index !== selected) { setSelected(index); setPlaybackError(false) } }}>
              <span aria-hidden="true">{index === selected ? '▶' : index + 1}</span>
              <span><strong>{video.title || name}</strong><small>{date(video)}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
