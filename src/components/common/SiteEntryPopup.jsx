import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLanguage } from '../../i18n/useLanguage'
import { localizedValue } from '../../i18n/localizedContent'

export function SiteEntryPopup({ featured }) {
  const { language, t } = useLanguage()
  const dialogRef = useRef(null)
  const storageKey = `brahmam-entry-popup:${featured.id}:${featured.updatedAt}`
  const [open, setOpen] = useState(() => {
    try {
      return !sessionStorage.getItem(storageKey)
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!open) return
    const dialog = dialogRef.current
    dialog.showModal()
    try {
      sessionStorage.setItem(storageKey, 'shown')
    } catch {
      // The dialog still works for this page when browser storage is disabled.
    }
    return () => dialog.close()
  }, [open, storageKey])

  if (!open) return null
  const close = () => setOpen(false)
  return (
    <dialog
      ref={dialogRef}
      className="site-entry-popup"
      aria-label={t('navigation.registration')}
      onCancel={close}
      onClick={(event) => { if (event.target === event.currentTarget) close() }}
    >
      <div className="site-entry-popup__dialog">
        <button type="button" className="site-entry-popup__close" aria-label={t('classesPromo.dismiss')} onClick={close}>×</button>
        <img src={featured.image} alt={localizedValue(featured, 'title', language)} onError={close} />
        <Link to={featured.href} onClick={close}>{t('classesPromo.register')}</Link>
      </div>
    </dialog>
  )
}
