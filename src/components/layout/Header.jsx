import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { Brand } from '../common/Brand'
import { MenuIcon } from '../common/MenuIcon'
import { SocialLinks } from '../common/SocialLinks'
import { WhatsAppCommunityLink } from '../common/WhatsAppButton'
import { NAVIGATION_ITEMS } from '../../data/siteContent'
import { useScrollThreshold } from '../../hooks/useScrollThreshold'
import { useLanguage } from '../../i18n/useLanguage'
import { getUserSession } from '../../services/userAuthApi'

function avatarLetters(name) {
  return Array.from(String(name ?? '').trim()).slice(0, 2).join('').toLocaleUpperCase() || 'U'
}

export function Header({ forceSolid = false }) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [isLanguageOpen, setIsLanguageOpen] = useState(false)
  const [user, setUser] = useState(null)
  const { pathname } = useLocation()
  const navigationRef = useRef(null)
  const languageRef = useRef(null)
  const { language, setLanguage, t } = useLanguage()
  const isScrolled = useScrollThreshold()

  useEffect(() => {
    let active = true
    let requestNumber = 0
    const refreshSession = () => {
      const currentRequest = ++requestNumber
      getUserSession()
        .then(({ user: account }) => { if (active && currentRequest === requestNumber) setUser(account) })
        .catch(() => { if (active && currentRequest === requestNumber) setUser(null) })
    }
    refreshSession()
    window.addEventListener('brahmam:auth-changed', refreshSession)
    return () => {
      active = false
      window.removeEventListener('brahmam:auth-changed', refreshSession)
    }
  }, [pathname])
  const closeMenu = () => {
    setIsMenuOpen(false)
    navigationRef.current?.querySelectorAll('details[open]').forEach((item) => {
      item.removeAttribute('open')
    })
  }

  useEffect(() => {
    document.body.classList.toggle('menu-open', isMenuOpen)

    const closeOnEscape = (event) => {
      if (event.key === 'Escape') {
        closeMenu()
        setIsLanguageOpen(false)
      }
    }
    const closeLanguageOnOutsideClick = (event) => {
      if (!languageRef.current?.contains(event.target)) setIsLanguageOpen(false)
    }

    window.addEventListener('keydown', closeOnEscape)
    window.addEventListener('pointerdown', closeLanguageOnOutsideClick)

    return () => {
      document.body.classList.remove('menu-open')
      window.removeEventListener('keydown', closeOnEscape)
      window.removeEventListener('pointerdown', closeLanguageOnOutsideClick)
    }
  }, [isMenuOpen])

  useEffect(() => {
    if (isMenuOpen && navigationRef.current) {
      navigationRef.current.scrollTop = 0
    }
  }, [isMenuOpen])

  return (
    <>
    <header className={`site-header${isScrolled || forceSolid ? ' site-header--scrolled' : ''}`}>
      <Brand onClick={closeMenu} />

      <nav
        ref={navigationRef}
        id="primary-navigation"
        className={`primary-navigation${isMenuOpen ? ' primary-navigation--open' : ''}`}
        aria-label={t('navigation.label')}
      >
        {NAVIGATION_ITEMS.map(({ id, href, featured, children }) => (
          children ? (
            <details className="navigation-dropdown" key={id}>
              <summary>
                <MenuIcon name={id} />
                {t(`navigation.${id}`)}
                <svg className="navigation-dropdown__chevron" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </summary>
              <div className="navigation-dropdown__menu">
                {children.map((child) => (
                  <Link to={child.href} key={child.id} onClick={closeMenu}>
                    <MenuIcon name={child.id} />
                    {t(`navigation.${child.id}`)}
                  </Link>
                ))}
              </div>
            </details>
          ) : (
            <Link
              className={id === 'registration' ? 'class-promo primary-navigation__classes' : featured ? 'primary-navigation__featured' : undefined}
              to={href}
              key={id}
              onClick={closeMenu}
            >
              <MenuIcon name={id} />
              {t(`navigation.${id}`)}
              {id === 'registration' && <span aria-hidden="true" className="class-promo__arrow" />}
            </Link>
          )
        ))}

        <div className="primary-navigation__social-block">
          <SocialLinks as="div" className="primary-navigation__socials" />
          <WhatsAppCommunityLink showIcon />
        </div>
      </nav>

      <div className="site-header__actions">
        {user ? (
          <Link className="header-avatar" to="/dashboard" onClick={closeMenu} title={`Dashboard for ${user.fullName}`} aria-label={`${user.fullName}, open your dashboard`}>
            {avatarLetters(user.fullName)}
          </Link>
        ) : (
          <Link className="header-login" to="/login" onClick={closeMenu}>
            <MenuIcon name="login" />Login
          </Link>
        )}
        <button
          className={`menu-button${isMenuOpen ? ' menu-button--open' : ''}`}
          type="button"
          aria-label={t(isMenuOpen ? 'navigation.close' : 'navigation.open')}
          aria-controls="primary-navigation"
          aria-expanded={isMenuOpen}
          onClick={() => {
            setIsLanguageOpen(false)
            setIsMenuOpen((currentValue) => !currentValue)
          }}
        >
          <span />
          <span />
        </button>
      </div>
    </header>

    <div className="header-language" ref={languageRef}>
      <button
        className="header-language__trigger"
        type="button"
        aria-label={t('language.label')}
        aria-haspopup="menu"
        aria-expanded={isLanguageOpen}
        onClick={() => setIsLanguageOpen((current) => !current)}
      >
        <span className="header-language__flag" aria-hidden="true">{language === 'en' ? '🇬🇧' : '🇮🇳'}</span>
        <span className="header-language__code" aria-hidden="true">{language === 'en' ? 'EN' : 'தமிழ்'}</span>
        <svg aria-hidden="true" className="header-language__chevron" viewBox="0 0 12 8">
          <path d="m1 1 5 5 5-5" />
        </svg>
      </button>

      {isLanguageOpen && (
        <div className="header-language__popover" role="menu" aria-label={t('language.label')}>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={language === 'en'}
            className={language === 'en' ? 'is-active' : undefined}
            onClick={() => {
              setLanguage('en')
              setIsLanguageOpen(false)
            }}
          >
            <span className="header-language__option-label" lang="en"><span aria-hidden="true">🇬🇧</span>{t('language.english')}</span>
            <span aria-hidden="true">{language === 'en' ? '✓' : ''}</span>
          </button>
          <button
            type="button"
            role="menuitemradio"
            aria-checked={language === 'ta'}
            className={language === 'ta' ? 'is-active' : undefined}
            onClick={() => {
              setLanguage('ta')
              setIsLanguageOpen(false)
            }}
          >
            <span className="header-language__option-label" lang="ta"><span aria-hidden="true">🇮🇳</span>{t('language.tamil')}</span>
            <span aria-hidden="true">{language === 'ta' ? '✓' : ''}</span>
          </button>
        </div>
      )}
    </div>
    </>
  )
}
