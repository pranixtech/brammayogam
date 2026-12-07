import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getEntryPopup } from '../../services/entryPopupApi'
import { useLanguage } from '../../i18n/useLanguage'

function popupSessionKey(popup) {
  return `brahmam-entry-popup:${popup.id}:${popup.updatedAt}`
}

export function SiteEntryPopup() {
  const { language } = useLanguage()
  const [popup, setPopup] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    getEntryPopup(controller.signal)
      .then(({ popup: publishedPopup }) => {
        if (!publishedPopup) return
        const storageKey = popupSessionKey(publishedPopup)
        try {
          if (window.sessionStorage.getItem(storageKey)) return
          window.sessionStorage.setItem(storageKey, 'shown')
        } catch {
          // If session storage is unavailable, show the current popup normally.
        }
        setPopup(publishedPopup)
      })
      .catch((error) => {
        if (error.name !== 'AbortError') console.error('Unable to load entry popup:', error.message)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!popup) return undefined
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setPopup(null)
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [popup])

  if (!popup) return null
  return (
    <div className="site-entry-popup" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) setPopup(null)
    }}>
      <section className="site-entry-popup__dialog" role="dialog" aria-modal="true" aria-label="Brahmam Foundation announcement">
        <button type="button" className="site-entry-popup__close" aria-label="Close announcement" onClick={() => setPopup(null)}>×</button>
        <img src={popup.image} alt={popup.title} />
        <div className="site-entry-popup__footer">
          <div>
            <strong>{popup.title}</strong>
            {popup.feeAmount != null && <span>₹{popup.feeAmount.toLocaleString('en-IN', { maximumFractionDigits: 2 })}{popup.nonRefundable ? ` · ${language === 'ta' ? 'திருப்பித் தரப்படாது' : 'Non-refundable'}` : ''}</span>}
          </div>
          <Link to={`/registration?classId=${encodeURIComponent(popup.classId)}`} onClick={() => setPopup(null)}>
            {language === 'ta' ? 'பதிவு செய்யவும்' : 'Register'}
          </Link>
        </div>
      </section>
    </div>
  )
}
