import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { MenuIcon } from '../components/common/MenuIcon'
import { RegistrationPrice } from '../components/payments/RegistrationPrice'
import { useRegistrationPrice } from '../components/payments/useRegistrationPrice'
import { useRecordingData } from '../utils/useRecordingData'
import { useRecordingProgress } from '../utils/recordingProgress'
import { attachRecordingStream } from '../utils/recordingStream'
import { formatIndiaDate, formatIndiaTime } from '../utils/indiaTime'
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
  // The catalog, checkout and player share a pathname. Reset the scroll position
  // when switching views so a card far down the list opens at the payment panel.
  useEffect(() => {
    window.scrollTo({ top: 0, behavior: 'instant' })
  }, [params])
  return (
    <section className="recordings-page" aria-labelledby="recordings-heading">
      <h1 id="recordings-heading">{t('navigation.recordings')}</h1>
      {open ? (
        <>
          <nav className="recordings-links">
            <Link to={root}><MenuIcon name="recordings" />{t('recordings.catalog')}</Link>
            {!history && <Link to={purchases}><MenuIcon name="purchases" />{t('recordings.purchases')}</Link>}
          </nav>
          <MemberView key={params.toString()} history={history} purchase={purchase} classId={classId} recordingId={recordingId} />
        </>
      ) : (
        <CatalogView />
      )}
    </section>
  )
}

function CatalogView() {
  const [selected, setSelected] = useState(null)
  const { data, error } = useRecordingData(api + '/catalog')
  const course = data?.classes.find(item => item.classId === selected?.classId)
  const session = course?.sessions.find(item => item.recordingId === selected.recordingId)
  return (
    <>
      <RecordingCatalog catalog={error ? null : data} failed={error} onSelect={setSelected} />
      {!error && session?.configured && !session.purchased && (
        <CodeForm course={{ ...course, ...session }} onClose={() => setSelected(null)} />
      )}
    </>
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
      await post('/access', {
        classId: course.classId, recordingId: course.recordingId, code: new FormData(event.currentTarget).get('code'),
      })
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
      {course.expiresAt && <small className="recording-code-time" role="status">
        {t(course.available ? 'recordings.expires' : 'recordings.expired')} · {formatIndiaTime(course.expiresAt, language)}
      </small>}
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
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState('')
  const title = (item) => language === 'ta' && item.classTitleTa ? item.classTitleTa : item.classTitle
  const query = purchase ? '?purchase=' + encodeURIComponent(purchase) : sessionLink({ classId, recordingId })

  const { data, error: loadError } = useRecordingData(api + (history ? '/purchases' : query))
  useEffect(() => {
    if (loadError?.status === 401 || loadError?.code === 'GOOGLE_REQUIRED') {
      const destination = history ? purchases : root + query
      navigate('/login?returnTo=' + encodeURIComponent(destination), { replace: true })
    }
  }, [history, navigate, query, loadError])

  const course = data?.course
  const unavailable = data?.unavailable || loadError
  const price = useRegistrationPrice(!unavailable && data?.recordings?.length === 0 ? course?.country : '', (course?.priceInr ?? 0) / 100)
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

  if (unavailable) {
    const lastOrder = pending || course?.orderId
    return (
      <section className="recordings-panel recordings-gate">
        {course && <h2>{sessionTitle(course, t)}</h2>}
        <p role="alert">{data?.unavailable === 'removed' ? t('recordings.removed')
          : data?.unavailable === 'expired' ? t('recordings.expired') + ' · ' + formatIndiaTime(course.expiresAt, language)
            : loadError.status === 403 ? t('recordings.invalid') : loadError.message}</p>
        <Link to={root}><MenuIcon name="recordings" />{t('recordings.catalog')}</Link>
        {lastOrder && !course?.purchased && (
          <div><button type="button" className="recordings-link" disabled={busy} onClick={() => pay(lastOrder)}>{t('recordings.check')}</button></div>
        )}
        {error && <p role="alert">{error}</p>}
      </section>
    )
  }
  if (!data) return <p role="status">{t('recordings.loading')}</p>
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
            <small>{formatIndiaTime(order.paidAt || order.createdAt, language)}</small></div>
          {order.paidAt ? (order.available ? <Link to={purchaseLink(order.orderId)}>{t('recordings.watch')} →</Link>
            : <small>{t('recordings.removed')}</small>)
            : <button type="button" className="recordings-link" disabled={busy} onClick={() => pay(order.orderId)}>{t('recordings.check')}</button>}
        </div>
      ))}
    </section>
  )
  if (data.recordings.length) return <Player videos={data.recordings} viewer={data.viewer} name={title(course)} expiresAt={course.purchased ? null : course.expiresAt} />
  const lastOrder = pending || course.orderId
  return (
    <section className="recordings-panel recordings-gate">
      <p className="recordings-caption">{title(course)}</p>
      <h2>{sessionTitle(course, t)}</h2>
      <ViewingDeadline date={course.deleteAt} />
      <small>{t('recordings.expires')} · {formatIndiaTime(course.expiresAt, language)}</small>
      <fieldset disabled={busy}>
        <RegistrationPrice price={price} disabled={busy} showTerms={false} />
        {error && <p role="alert">{error}</p>}
        <button type="button" className="recordings-cta" disabled={price.loading} onClick={() => pay()}>
          {busy ? t('recordings.processing') : t('recordings.buy') + ' · ' + price.label}
        </button>
        <PaymentMethods currency={price.currency} />
        {lastOrder && <button type="button" className="recordings-link" onClick={() => pay(lastOrder)}>{t('recordings.check')}</button>}
      </fieldset>
      <p>{t('recordings.ownership')}</p>
    </section>
  )
}

function RecordingScreen({ current, viewer, name }) {
  const { t } = useLanguage()
  const [playbackError, setPlaybackError] = useState(false)
  // A status refresh may report an optimized file while this session is playing.
  // Keep its original byte layout until the viewer opens the recording again.
  const [source] = useState(() => ({
    videoUrl: current.videoUrl || api + '/' + current.id + '/video',
    hlsUrl: current.hlsUrl,
  }))
  const videoRef = useRecordingProgress(viewer, current.id)
  useEffect(() => attachRecordingStream(videoRef.current, source, () => setPlaybackError(true)), [source, videoRef])
  return (
    <>
      <div className="recordings-screen" onContextMenu={(event) => event.preventDefault()}>
        <video ref={videoRef} poster={current.coverUrl || undefined} controls playsInline
          controlsList="nodownload noremoteplayback nofullscreen" disablePictureInPicture disableRemotePlayback preload="metadata"
          aria-label={current.title || name} />
        <span aria-hidden="true">Brahmam Foundation · #{viewer}</span>
        {document.fullscreenEnabled && <button type="button" aria-label={t('recordings.fullscreen')} onClick={(event) => {
          if (document.fullscreenElement) document.exitFullscreen()
          else event.currentTarget.parentElement.requestFullscreen()
        }}>⛶</button>}
      </div>
      {playbackError && <p role="alert">{t('recordings.playbackError')}</p>}
    </>
  )
}

function Player({ videos, name, viewer, expiresAt }) {
  const { t, language } = useLanguage()
  const [selected, setSelected] = useState(videos[0].id)
  const current = videos.find(video => video.id === selected) ?? videos[0]
  const date = (video) => formatIndiaDate(video.createdAt, language)
  return (
    <div className="recordings-library">
      <article className="recordings-panel recordings-player">
        <RecordingScreen key={viewer + ':' + current.id} current={current} viewer={viewer} name={name} />
        <div>
          <p className="recordings-caption">{name}</p>
          <h2>{current.title || t('recordings.video') + ' #' + current.id}</h2>
          <ViewingDeadline date={current.deleteAt} />
          {expiresAt && <small className="recording-code-time">{t('recordings.expires')} · {formatIndiaTime(expiresAt, language)}</small>}
          <small>{t('recordings.added')} · {date(current)}</small>
        </div>
      </article>
      {videos.length > 1 && (
        <div className="recordings-panel recordings-playlist">
          {videos.map((video, index) => (
            <button key={video.id} type="button" aria-pressed={video.id === current.id}
              onClick={() => setSelected(video.id)}>
              <span aria-hidden="true">{video.id === current.id ? '▶' : index + 1}</span>
              <span><strong>{video.title || name}</strong><small>{date(video)}</small></span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
