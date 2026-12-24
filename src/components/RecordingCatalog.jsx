import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import fallback from '../assets/meditation-sunrise.png'
import { useLanguage } from '../i18n/useLanguage'
import { request } from '../services/apiClient'
import { formatPaymentAmount } from '../utils/paymentAmount'

function ClassCard({ course, onSelect }) {
  const { language, t } = useLanguage()
  const title = language === 'ta' && course.classTitleTa ? course.classTitleTa : course.classTitle
  const playable = course.purchased || course.unlocked
  const free = course.priceInr === 0
  const [broken, setBroken] = useState(false)
  const poster = !broken && course.poster
  const count = course.titles.length

  return (
    <article className="recordings-panel recording-card">
      <div className="recording-card__cover">
        <img loading="lazy" alt="" className={poster ? '' : 'is-fallback'} src={poster || fallback}
          onError={() => setBroken(true)} />
        <span>▸ {count} {t(count === 1 ? 'recordings.video' : 'recordings.count')}</span>
      </div>
      <div className="recording-card__body">
        <h3>{title}</h3>
        <ol>
          {course.titles.map((name, index) => (
            <li key={index}><span aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
              {name || t('recordings.video') + ' ' + (index + 1)}
            </li>
          ))}
        </ol>
        <div className="recording-card__action">
          {playable ? (
            <>
              <strong className="recording-card__owned">✓ {t(course.purchased ? 'recordings.owned' : 'recordings.free')}</strong>
              <Link className="recordings-cta" to={'/class-recordings?classId=' + course.classId}
                aria-label={t('recordings.play') + ' ' + title}>▶ {t('recordings.play')}</Link>
            </>
          ) : course.available ? (
            <>
              <strong>{free ? t('recordings.free') : formatPaymentAmount(course.priceInr / 100, 'INR')}
                {course.priceUsd && <small>{formatPaymentAmount(course.priceUsd / 100, 'USD')} USD</small>}
              </strong>
              <button className="recordings-cta" type="button" onClick={() => onSelect(course)}
                aria-haspopup="dialog" aria-label={t(free ? 'recordings.unlock' : 'recordings.purchase') + ' ' + title}>
                {t(free ? 'recordings.unlock' : 'recordings.purchase')}
              </button>
            </>
          ) : <small>{t('recordings.unavailable')}</small>}
        </div>
      </div>
    </article>
  )
}

export function RecordingCatalog({ onSelect }) {
  const { t } = useLanguage()
  const [courses, setCourses] = useState(null)
  const [failed, setFailed] = useState(false)
  const [filter, setFilter] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    request('/api/class-recordings/catalog', { signal: controller.signal })
      .then((data) => setCourses(data.classes))
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])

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
        <Link to="/class-recordings?view=purchases">{t('recordings.purchases')} →</Link>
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
            {group.classes.map((course) => <ClassCard key={course.classId} course={course} onSelect={onSelect} />)}
          </div>
        </section>
      ))}
    </>
  )
}
