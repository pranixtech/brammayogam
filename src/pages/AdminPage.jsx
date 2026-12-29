import { StaffManager } from './StaffPage'
import { AdminPayments } from '../components/admin/AdminPayments'
import { Fragment, useEffect, useRef, useState } from 'react'
import { AdminVideoManager } from '../components/admin/AdminVideoManager'
import { Navigate, NavLink, Outlet, Route, Routes, useNavigate, useSearchParams } from 'react-router-dom'
import { AdminPhotosManager } from '../components/admin/AdminPhotosManager'
import { AdminActivitiesManager } from '../components/admin/AdminActivitiesManager'
import { AdminAdsManager } from '../components/admin/AdminAdsManager'
import { AdminContributionsManager } from '../components/admin/AdminContributionsManager'
import { AdminDonationsManager } from '../components/admin/AdminDonationsManager'
import { AdminBankDetailsManager } from '../components/admin/AdminBankDetailsManager'
import { AdminClassesManager } from '../components/admin/AdminClassesManager'
import { AdminClassRecordings } from '../components/admin/AdminClassRecordings'
import { AdminQuotesManager } from '../components/admin/AdminQuotesManager'
import { AdminSubmissionsPanel } from '../components/admin/AdminSubmissionsPanel'
import { AdminFeedbackManager } from '../components/admin/AdminFeedbackManager'
import { AdminDeekshaManager } from '../components/admin/AdminDeekshaManager'
import { AdminEntryPopupManager } from '../components/admin/AdminEntryPopupManager'
import { AdminSpiritualImageManager } from '../components/admin/AdminSpiritualImageManager'
import { AdminUsersManager } from '../components/admin/AdminUsersManager'
import { AdminHeroImagesManager } from '../components/admin/AdminHeroImagesManager'
import { MainLogo } from '../components/common/MainLogo'
import {
  createHomeVideo,
  createVideo,
  deleteHomeVideo,
  deleteVideo,
  getAdminSession,
  getHomeVideos,
  getVideos,
  loginAdmin,
  logoutAdmin,
  notifyHomeVideosUpdated,
  notifyVideosUpdated,
} from '../services/galleryApi'
import {
  createGuruInterview,
  deleteGuruInterview,
  getGuruInterviews,
  notifyGuruInterviewsUpdated,
} from '../services/guruContentApi'
import { connectAdminNotifications } from '../services/adminRealtime'
import { formatIndiaTime } from '../utils/indiaTime'

function RegistrationsRoute() {
  const [params] = useSearchParams()
  const id = params.get('registration') || ''
  const focus = /^\d+$/.test(id) ? id : ''
  return <AdminSubmissionsPanel kind="registrations" focusRegistrationId={focus} key={focus} />
}

const ADMIN_ROUTES = [
  { id: 'photos', path: 'photos/:category?', label: 'Photos', icon: '▦', element: <AdminPhotosManager /> },
  { id: 'hero-images', label: 'Hero Slider', icon: '▰', element: <AdminHeroImagesManager /> },
  { id: 'youtube', label: 'Gallery Videos', icon: '▶', element: (
      <AdminVideoManager
        sectionId="admin-videos-title"
        kicker="Video gallery"
        heading="Add gallery video"
        description="Paste an individual YouTube video, Short, Live or youtu.be link. These videos appear only in the public video gallery."
        emptyMessage="No gallery videos have been added yet."
        loadVideos={getVideos}
        addVideo={createVideo}
        removeVideo={deleteVideo}
        notifyUpdated={notifyVideosUpdated}
        deleteConfirmation="Remove this video from the gallery?"
      />
    ) },
  { id: 'home-videos', label: 'Home Videos', icon: '◉', element: (
      <AdminVideoManager
        sectionId="admin-home-videos-title"
        kicker="Homepage feature"
        heading="Add homepage video"
        description="Add up to four YouTube videos shown directly below “A moment of quiet wisdom.” This list is separate from the video gallery."
        emptyMessage="No homepage videos have been added yet."
        limit={4}
        loadVideos={getHomeVideos}
        addVideo={createHomeVideo}
        removeVideo={deleteHomeVideo}
        notifyUpdated={notifyHomeVideosUpdated}
        deleteConfirmation="Remove this video from the homepage?"
      />
    ) },
  { id: 'guru-interviews', label: 'Guru’s Interviews', icon: '◌', element: (
      <AdminVideoManager
        sectionId="admin-guru-interviews-title"
        kicker="Guru conversations"
        heading="Guru’s Interviews"
        description="Add up to three YouTube interview videos shown below the homepage image slider."
        emptyMessage="No Guru interview videos have been added yet."
        limit={3}
        loadVideos={getGuruInterviews}
        addVideo={createGuruInterview}
        removeVideo={deleteGuruInterview}
        notifyUpdated={notifyGuruInterviewsUpdated}
        deleteConfirmation="Remove this Guru interview from the homepage?"
      />
    ) },
  { id: 'spiritual-image', label: 'Aadhi Nathar Image', icon: '◆', element: <AdminSpiritualImageManager /> },
  { id: 'quotes', label: 'Quotes', icon: '“', element: <AdminQuotesManager /> },
  { id: 'ads', label: 'Ads', icon: '✦', element: <AdminAdsManager /> },
  { id: 'entry-popup', label: 'Class Banner & Popup', icon: '▤', element: <AdminEntryPopupManager /> },
  { id: 'activities', label: 'Upcoming Activities', icon: '◷', element: <AdminActivitiesManager /> },
  { id: 'contributions', label: 'Annathanam', icon: '♡', element: <AdminContributionsManager /> },
  { id: 'payments', label: 'Payments', icon: '▤', element: <AdminPayments /> },
  { id: 'donations', label: 'Donations', icon: '₹', element: <AdminDonationsManager /> },
  { id: 'bank-details', label: 'Bank Details', icon: '▣', element: <AdminBankDetailsManager /> },
  { id: 'classes', label: 'Upcoming Classes', icon: '◇', element: <AdminClassesManager /> },
  { id: 'class-recordings', label: 'Class Recordings', icon: '▶', element: <AdminClassRecordings /> },
  { id: 'registrations', label: 'Registrations', icon: '✓', element: <RegistrationsRoute /> },
  { id: 'staff', label: 'Staff', icon: '♧', element: <StaffManager /> },
  { id: 'users', label: 'Users', icon: '♙', element: <AdminUsersManager /> },
  { id: 'deeksha', label: 'Deeksha', icon: 'ॐ', element: <AdminDeekshaManager /> },
  { id: 'feedback', label: 'Feedback', icon: '♬', element: <AdminFeedbackManager /> },
]

function LoginForm({ onLogin }) {
  const [form, setForm] = useState({ username: '', password: '' })
  const [isPasswordVisible, setIsPasswordVisible] = useState(false)
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const payload = await loginAdmin(form)
      onLogin(payload.admin)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="admin-login">
      <section className="admin-login__card" aria-labelledby="admin-login-title">
        <MainLogo className="admin-login__logo" />
        <p className="section-kicker">Brahmam Foundation</p>
        <h1 id="admin-login-title">Site admin</h1>
        <p>Sign in to manage media, class registrations and public feedback.</p>

        <form className="admin-form" onSubmit={handleSubmit}>
          <label>
            <span>Username</span>
            <input
              name="username"
              value={form.username}
              autoComplete="username"
              required
              onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))}
            />
          </label>
          <div className="admin-form__field">
            <label htmlFor="admin-password">Password</label>
            <span className="admin-password-field">
              <input
                id="admin-password"
                type={isPasswordVisible ? 'text' : 'password'}
                name="password"
                value={form.password}
                autoComplete="current-password"
                required
                onChange={(event) => setForm((current) => ({ ...current, password: event.target.value }))}
              />
              <button
                type="button"
                className="admin-password-field__toggle"
                aria-label={isPasswordVisible ? 'Hide password' : 'Show password'}
                aria-pressed={isPasswordVisible}
                onClick={() => setIsPasswordVisible((current) => !current)}
              >
                {isPasswordVisible ? 'Hide' : 'Show'}
              </button>
            </span>
          </div>
          {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}
          <button className="admin-button admin-button--primary" type="submit" disabled={isSubmitting}>
            {isSubmitting ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </section>
    </div>
  )
}

function AdminDashboard({ admin, onLogout }) {
  const navigate = useNavigate()
  const [isNavigationOpen, setIsNavigationOpen] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false)
  const notificationsRef = useRef(null)
  const navigationRef = useRef(null)
  const navigationTriggerRef = useRef(null)

  useEffect(() => {
    if (!isNavigationOpen) return undefined

    document.body.classList.add('admin-drawer-open')
    navigationRef.current?.querySelector('.admin-main-tabs__close')?.focus()

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setIsNavigationOpen(false)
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

  useEffect(() => connectAdminNotifications((registration) => {
    if (!registration?.id) return
    setNotifications((current) => {
      if (current.some((item) => String(item.registration.id) === String(registration.id))) return current
      return [{ id: `${registration.id}-${Date.now()}`, registration, isRead: false }, ...current].slice(0, 20)
    })
  }), [])

  useEffect(() => {
    const closeOnOutsideClick = (event) => {
      if (!notificationsRef.current?.contains(event.target)) setIsNotificationsOpen(false)
    }
    window.addEventListener('pointerdown', closeOnOutsideClick)
    return () => window.removeEventListener('pointerdown', closeOnOutsideClick)
  }, [])

  const unreadNotifications = notifications.filter((notification) => !notification.isRead).length

  const openRegistrationNotification = (notification) => {
    setNotifications((current) => current.map((item) => (
      item.id === notification.id ? { ...item, isRead: true } : item
    )))
    setIsNotificationsOpen(false)
    setIsNavigationOpen(false)
    navigate(`/admin/registrations?registration=${encodeURIComponent(notification.registration.id)}`)
    window.requestAnimationFrame(() => document.getElementById('admin-registrations-title')?.scrollIntoView({ block: 'start' }))
  }

  return (
    <div className="admin-dashboard">
      <header className="admin-dashboard__header">
        <div className="admin-dashboard__identity">
          <button
            ref={navigationTriggerRef}
            className="admin-navigation-trigger"
            type="button"
            aria-label="Open admin navigation"
            aria-controls="admin-main-navigation"
            aria-expanded={isNavigationOpen}
            onClick={() => {
              setIsNotificationsOpen(false)
              setIsNavigationOpen(true)
            }}
          >
            <svg aria-hidden="true" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 6h18M3 12h18M3 18h18" />
            </svg>
            <span>Menu</span>
          </button>
          <a href="/" className="admin-dashboard__brand" aria-label="Return to Brahmam Foundation">
            <MainLogo />
            <span><strong>Brahmam Foundation</strong><small>Site administration</small></span>
          </a>
        </div>
        <div className="admin-dashboard__account">
          <div className="admin-notifications" ref={notificationsRef}>
            <button
              className="admin-notifications__trigger"
              type="button"
              aria-label={`Registration notifications${unreadNotifications ? `, ${unreadNotifications} unread` : ''}`}
              aria-haspopup="dialog"
              aria-expanded={isNotificationsOpen}
              onClick={() => setIsNotificationsOpen((current) => !current)}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
              {unreadNotifications > 0 && <span>{unreadNotifications > 99 ? '99+' : unreadNotifications}</span>}
            </button>
            {isNotificationsOpen && (
              <section className="admin-notifications__panel" aria-label="Registration notifications">
                <header><strong>Notifications</strong>{unreadNotifications > 0 && <button type="button" onClick={() => setNotifications((current) => current.map((item) => ({ ...item, isRead: true })))}>Mark all read</button>}</header>
                {notifications.length ? (
                  <div className="admin-notifications__list">
                    {notifications.map((notification) => (
                      <button className={notification.isRead ? '' : 'is-unread'} type="button" key={notification.id} onClick={() => openRegistrationNotification(notification)}>
                        <span className="admin-notifications__dot" aria-hidden="true" />
                        <span><strong>New class registration</strong><small>{notification.registration.fullName} · {notification.registration.classTitle || 'General enquiry'}</small><time>{formatIndiaTime(notification.registration.createdAt)}</time></span>
                      </button>
                    ))}
                  </div>
                ) : <p>No new registration notifications.</p>}
              </section>
            )}
          </div>
          <span>Signed in as {admin.username}</span>
          <button type="button" className="admin-button admin-button--quiet" onClick={onLogout}>Log out</button>
        </div>
      </header>

      {isNavigationOpen && (
        <button
          className="admin-navigation-backdrop"
          type="button"
          tabIndex={-1}
          aria-label="Close admin navigation"
          onClick={() => {
            setIsNavigationOpen(false)
            navigationTriggerRef.current?.focus()
          }}
        />
      )}

      <section className="admin-dashboard__content">
        <nav inert={!isNavigationOpen} ref={navigationRef} id="admin-main-navigation" className={`admin-main-tabs${isNavigationOpen ? ' admin-main-tabs--open' : ''}`} aria-label="Site management">
          <div className="admin-main-tabs__heading">
            <strong>Site management</strong>
            <button className="admin-main-tabs__close" type="button" aria-label="Close admin navigation" onClick={() => {
              setIsNavigationOpen(false)
              navigationTriggerRef.current?.focus()
            }}>×</button>
          </div>
          {ADMIN_ROUTES.map((tab) => (
            <NavLink
              key={tab.id}
              to={`/admin/${tab.id}`}
              className={({ isActive }) => isActive ? 'is-active' : ''}
              onClick={() => {
                setIsNavigationOpen(false)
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
          <Outlet />
        </div>
      </section>
    </div>
  )
}

export function AdminPage() {
  const [admin, setAdmin] = useState(null)
  const [isCheckingSession, setIsCheckingSession] = useState(true)

  useEffect(() => {
    getAdminSession()
      .then((payload) => setAdmin(payload.admin))
      .catch(() => setAdmin(null))
      .finally(() => setIsCheckingSession(false))
  }, [])

  const handleLogout = async () => {
    await logoutAdmin().catch(() => undefined)
    setAdmin(null)
  }

  if (isCheckingSession) return <div className="admin-loading">Loading administration…</div>
  if (!admin) return <LoginForm onLogin={setAdmin} />
  return (
    <Routes>
      <Route element={<AdminDashboard admin={admin} onLogout={handleLogout} />}>
        {ADMIN_ROUTES.map(({ id, path, label, element }) => (
          <Route key={id} path={path || id} element={
            <Fragment key={id}>
              <div className="admin-dashboard__intro">
                <div>
                  <p className="section-kicker">Site administration</p>
                  <h1>{label}</h1>
                </div>
              </div>
              {element}
            </Fragment>
          } />
        ))}
        <Route path="*" element={<Navigate to="/admin/photos/guru" replace />} />
      </Route>
    </Routes>
  )
}
