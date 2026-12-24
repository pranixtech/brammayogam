import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getEntryPopup } from '../../services/entryPopupApi'
import { useLanguage } from '../../i18n/useLanguage'
import { localizedValue } from '../../i18n/localizedContent'
import { MenuIcon } from './MenuIcon'

const DISMISS_KEY = 'brahmam-class-banner-dismissed'

function wasDismissed() {
  try {
    return sessionStorage.getItem(DISMISS_KEY) === 'yes'
  } catch {
    return false
  }
}

export function ClassBanner() {
  const { language, t } = useLanguage()
  const [dismissed, setDismissed] = useState(wasDismissed)
  const [featured, setFeatured] = useState(null)

  useEffect(() => {
    if (dismissed) return
    const controller = new AbortController()
    getEntryPopup(controller.signal)
      .then(({ popup }) => setFeatured(popup))
      .catch(() => {
        // The general class directory still works without a featured class.
      })
    return () => controller.abort()
  }, [dismissed])

  function dismiss() {
    setDismissed(true)
    try {
      sessionStorage.setItem(DISMISS_KEY, 'yes')
    } catch {
      // Dismiss on this page even if browser storage is unavailable.
    }
  }

  if (dismissed) return null
  const label = t('navigation.registration')
  const title = localizedValue(featured, 'title', language)
  const href = featured ? `/registration?classId=${encodeURIComponent(featured.classId)}` : '/registration'
  return (
    <aside className="class-promo class-banner" aria-label={label}>
      <Link className="class-banner__link" to={href}>
        <span className="class-banner__art">
          <MenuIcon name="registration" />
          {featured?.image && <img src={featured.image} alt="" onError={(event) => { event.currentTarget.hidden = true }} />}
        </span>
        <span className="class-banner__copy">
          {title && <span>{label}</span>}
          <strong>{title || label}</strong>
        </span>
        <span className="class-banner__action">
          <span>{featured ? t('classesPromo.register') : t('classesPromo.browse')}</span>
          <span aria-hidden="true" className="class-promo__arrow" />
        </span>
      </Link>
      <button type="button" aria-label={t('classesPromo.dismiss')} onClick={dismiss}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <path d="m3 3 10 10M13 3 3 13" />
        </svg>
      </button>
    </aside>
  )
}
