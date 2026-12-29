import { useEffect, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { MainLogo } from './MainLogo'

export function DashboardLayout({ area, title, menuTitle, items, account, onOpen, children }) {
  const { key } = useLocation()
  const [openKey, setOpenKey] = useState(null)
  const isNavigationOpen = openKey === key
  if (openKey !== null && !isNavigationOpen) setOpenKey(null)
  const navigationRef = useRef(null)
  const navigationTriggerRef = useRef(null)

  useEffect(() => {
    if (!isNavigationOpen) return undefined

    document.body.classList.add('admin-drawer-open')
    navigationRef.current?.querySelector('.admin-main-tabs__close')?.focus()

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setOpenKey(null)
        navigationTriggerRef.current?.focus()
      }

      if (event.key !== 'Tab') return
      const focusable = [...navigationRef.current.querySelectorAll('button, a[href]')]
        .filter((button) => button.getClientRects().length > 0)
      const currentIndex = focusable.indexOf(document.activeElement)
      if (event.shiftKey && currentIndex === 0) {
        event.preventDefault()
        focusable.at(-1)?.focus()
      } else if (!event.shiftKey && currentIndex === focusable.length - 1) {
        event.preventDefault()
        focusable[0]?.focus()
      }
    }

    window.addEventListener('keydown', handleKeyDown)

    return () => {
      document.body.classList.remove('admin-drawer-open')
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [isNavigationOpen])

  return (
    <div className="admin-dashboard">
      <header className="admin-dashboard__header">
        <div className="admin-dashboard__identity">
          <button
            ref={navigationTriggerRef}
            className="admin-navigation-trigger"
            type="button"
            aria-label={`Open ${area} navigation`}
            aria-controls="admin-main-navigation"
            aria-expanded={isNavigationOpen}
            onClick={() => {
              onOpen?.()
              setOpenKey(key)
            }}
          >
            <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
            <span>Menu</span>
          </button>
          <a href="/" className="admin-dashboard__brand" aria-label="Return to Brahmam Foundation">
            <MainLogo />
            <span><strong>Brahmam Foundation</strong><small>{title}</small></span>
          </a>
        </div>
        <div className="admin-dashboard__account">
          {account}
        </div>
      </header>

      {isNavigationOpen && (
        <button
          className="admin-navigation-backdrop"
          type="button"
          tabIndex={-1}
          aria-label={`Close ${area} navigation`}
          onClick={() => {
            setOpenKey(null)
            navigationTriggerRef.current?.focus()
          }}
        />
      )}

      <section className="admin-dashboard__content">
        <nav inert={!isNavigationOpen} ref={navigationRef} id="admin-main-navigation" className={`admin-main-tabs${isNavigationOpen ? ' admin-main-tabs--open' : ''}`} aria-label={menuTitle}>
          <div className="admin-main-tabs__heading">
            <strong>{menuTitle}</strong>
            <button className="admin-main-tabs__close" type="button" aria-label={`Close ${area} navigation`} onClick={() => {
              setOpenKey(null)
              navigationTriggerRef.current?.focus()
            }}>×</button>
          </div>
          {items.map((tab) => (
            <NavLink
              key={tab.id}
              to={`/${area}/${tab.id}`}
              className={({ isActive }) => isActive ? 'is-active' : ''}
              onClick={() => {
                setOpenKey(null)
                navigationTriggerRef.current?.focus({ preventScroll: true })
              }}
            >
              <span className="admin-main-tabs__icon" aria-hidden="true">{tab.icon}</span>
              <span className="admin-main-tabs__copy">
                <strong>{tab.label}</strong>
              </span>
            </NavLink>
          ))}
        </nav>

        <div className="admin-dashboard__workspace">
          {children}
        </div>
      </section>
    </div>
  )
}
