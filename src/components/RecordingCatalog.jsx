import { useState } from 'react'
import { Link } from 'react-router-dom'
import fallback from '../assets/meditation-sunrise.png'
import { useLanguage } from '../i18n/useLanguage'
import { MenuIcon } from './common/MenuIcon'
import { PaymentMethods } from './payments/PaymentMethods'
import { savedPosition } from '../utils/recordingProgress'
import { formatIndiaTime } from '../utils/indiaTime'
import { formatPaymentAmount } from '../utils/paymentAmount'

export function ViewingDeadline({ date }) {
  const { t, language } = useLanguage()
  if (!date) return null
  return (
    <small className="recording-deadline">
      {t('recordings.ends')} · <time dateTime={date}>{formatIndiaTime(date, language)}</time>
    </small>
  )
}

function Session({ course, session, onSelect, viewer }) {
  const { t } = useLanguage()
  const { recordingId, recordingTitle, priceInr, purchased, unlocked } = session
  const title = recordingTitle || t('recordings.video') + ' #' + recordingId
  const destination = '/class-recordings?classId=' + course.classId + '&recordingId=' + recordingId
  const playable = purchased || unlocked
  const play = t(playable && savedPosition(viewer, recordingId) ? 'recordings.resume' : 'recordings.play')
  const free = priceInr === 0
  const action = t(free ? 'recordings.unlock' : 'recordings.getAccess')
  return (
    <li>
      <h4>{title}</h4>
      <div className="recording-card__action">
        {playable ? (
          <>
            <strong className="recording-card__owned">✓ {t(purchased ? 'recordings.owned' : 'recordings.free')}</strong>
            <Link className="recordings-cta recording-card__play" to={destination}
              aria-label={play + ' ' + title}>▶ {play}</Link>
          </>
        ) : priceInr != null ? (
          <>
            <strong>{free ? t('recordings.free') : formatPaymentAmount(priceInr / 100, 'INR')}</strong>
            {course.authorized || (course.returningBuyer && !free) ? (
              <Link className="recordings-cta" to={destination} aria-label={action + ' ' + title}>{action}</Link>
            ) : (
              <button className="recordings-cta" type="button" onClick={() => onSelect({ ...course, ...session, viewer })}
                aria-haspopup="dialog" aria-label={action + ' ' + title}>{action}</button>
            )}
          </>
        ) : <small>{t('recordings.unpriced')}</small>}
      </div>
      {!playable && priceInr > 0 && <PaymentMethods compact />}
    </li>
  )
}

function ClassCard({ course, onSelect, viewer }) {
  const { language, t } = useLanguage()
  const title = language === 'ta' && course.classTitleTa ? course.classTitleTa : course.classTitle
  const [broken, setBroken] = useState(false)
  const poster = !broken && course.poster
  const count = course.sessions.length

  return (
    <article className="recordings-panel recording-card">
      <div className="recording-card__cover">
        <img loading="lazy" alt="" className={poster ? '' : 'is-fallback'} src={poster || fallback}
          onError={() => setBroken(true)} />
        <span>▸ {count} {t(count === 1 ? 'recordings.video' : 'recordings.count')}</span>
      </div>
      <div className="recording-card__body">
        <h3>{title}</h3>
        <ViewingDeadline date={course.deleteAt} />
        {course.sessions.some(s => !s.purchased && (s.priceInr === 0 || !course.returningBuyer)) && course.expiresAt && (
          <small className="recording-code-time">{t(course.available ? 'recordings.expires' : 'recordings.expired')} · <time dateTime={course.expiresAt}>{formatIndiaTime(course.expiresAt, language)}</time></small>
        )}
        <ol>
          {course.sessions.map(session => (
            <Session key={session.recordingId} course={course} session={session} onSelect={onSelect} viewer={viewer} />
          ))}
        </ol>
      </div>
    </article>
  )
}

export function RecordingCatalog({ catalog, failed, onSelect }) {
  const { t } = useLanguage()
  const courses = catalog?.classes
  const [filter, setFilter] = useState('')

  const groups = new Map()
  for (const course of courses || []) {
    const name = course.category || t('recordings.general')
    const key = (course.category || 'General').toLowerCase()
    if (!groups.has(key)) groups.set(key, { name, classes: [] })
    groups.get(key).classes.push(course)
  }
  return (
    <>
      <div className="recording-catalog__intro">
        <p>{t('recordings.catalogIntro')}</p>
        <Link to="/class-recordings?view=purchases"><MenuIcon name="purchases" />{t('recordings.purchases')}</Link>
      </div>
      {failed ? <p role="alert">{t('recordings.error')}</p> : !courses && <p role="status">{t('recordings.loading')}</p>}
      {courses?.length === 0 && <p className="recordings-panel recordings-empty">{t('recordings.noClasses')}</p>}
      {groups.size > 1 && (
        <div className="recording-catalog__filters" role="group" aria-label={t('recordings.all')}>
          <button type="button" aria-pressed={!filter} onClick={() => setFilter('')}>{t('recordings.all')}</button>
          {Array.from(groups, ([key, group]) => (
            <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{group.name}</button>
          ))}
        </div>
      )}
      {Array.from(groups, ([key, group]) => (!filter || key === filter) && (
        <section key={key} className="recording-catalog__section">
          <h2>{group.name}</h2>
          <div className="recording-catalog__grid">
            {group.classes.map((course) => <ClassCard key={course.classId} course={course} onSelect={onSelect} viewer={catalog.viewer} />)}
          </div>
        </section>
      ))}
    </>
  )
}
