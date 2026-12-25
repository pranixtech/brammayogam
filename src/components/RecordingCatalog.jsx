import { useState } from 'react'
import { Link } from 'react-router-dom'
import fallback from '../assets/meditation-sunrise.png'
import { useLanguage } from '../i18n/useLanguage'
import { MenuIcon } from './common/MenuIcon'
import { savedPosition } from '../utils/recordingProgress'
import { formatIndiaTime } from '../utils/indiaTime'

export function ViewingDeadline({ date }) {
  const { t, language } = useLanguage()
  if (!date) return null
  return (
    <small className="recording-deadline">
      {t('recordings.ends')} · <time dateTime={date}>{formatIndiaTime(date, language)}</time>
    </small>
  )
}

function SessionCard({ course, session, onSelect, viewer }) {
  const { language, t } = useLanguage()
  const { recordingId, recordingTitle, purchased, configured } = session
  const classTitle = language === 'ta' && course.classTitleTa ? course.classTitleTa : course.classTitle
  const title = recordingTitle || t('recordings.video') + ' #' + recordingId
  const [unavailable, setUnavailable] = useState([])
  const poster = [session.coverUrl, course.poster].find(src => src && !unavailable.includes(src))
  const action = purchased
    ? t(savedPosition(viewer, recordingId) ? 'recordings.resume' : 'recordings.play')
    : t('recordings.getAccess')
  const label = action + ' · ' + classTitle + ' · ' + title

  return (
    <article className="recordings-panel recording-card">
      <div className="recording-card__cover">
        <img loading="lazy" alt="" className={poster ? '' : 'is-fallback'} src={poster || fallback}
          onError={poster ? () => setUnavailable(previous => [...previous, poster]) : undefined} />
        {purchased && <span>✓ {t('recordings.owned')}</span>}
      </div>
      <div className="recording-card__body">
        <p className="recordings-caption">{classTitle}</p>
        <h3>{title}</h3>
        <ViewingDeadline date={session.deleteAt} />
        <div className="recording-card__action">
          {purchased ? (
            <Link className="recordings-cta recording-card__play" aria-label={label}
              to={'/class-recordings?classId=' + course.classId + '&recordingId=' + recordingId}>
              <span aria-hidden="true">▶</span> {action}
            </Link>
          ) : configured ? (
            <button className="recordings-cta" type="button" aria-haspopup="dialog" aria-label={label}
              onClick={() => onSelect({ classId: course.classId, recordingId })}>
              {action} <span aria-hidden="true">→</span>
            </button>
          ) : <small>{t('recordings.unpriced')}</small>}
        </div>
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
  const active = groups.has(filter) ? filter : ''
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
          <button type="button" aria-pressed={!active} onClick={() => setFilter('')}>{t('recordings.all')}</button>
          {Array.from(groups, ([key, group]) => (
            <button key={key} type="button" aria-pressed={active === key} onClick={() => setFilter(key)}>{group.name}</button>
          ))}
        </div>
      )}
      {Array.from(groups, ([key, group]) => (!active || key === active) && (
        <section key={key} className="recording-catalog__section">
          <h2>{group.name}</h2>
          <div className="recording-catalog__grid">
            {group.classes.map(course => course.sessions.map(session => (
              <SessionCard key={session.recordingId} course={course} session={session}
                onSelect={onSelect} viewer={catalog.viewer} />
            )))}
          </div>
        </section>
      ))}
    </>
  )
}
