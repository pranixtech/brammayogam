import { useEffect, useRef, useState } from 'react'
import { AdminVideoManager } from '../components/admin/AdminVideoManager'
import { AdminTranslationsEditor } from '../components/admin/AdminTranslationsEditor'
import { AdminActivitiesManager } from '../components/admin/AdminActivitiesManager'
import { AdminAdsManager } from '../components/admin/AdminAdsManager'
import { AdminContributionsManager } from '../components/admin/AdminContributionsManager'
import { AdminDonationsManager } from '../components/admin/AdminDonationsManager'
import { AdminBankDetailsManager } from '../components/admin/AdminBankDetailsManager'
import { AdminClassesManager } from '../components/admin/AdminClassesManager'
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
  deleteGalleryPhoto,
  deleteHomeVideo,
  deleteVideo,
  getAdminSession,
  getGalleryPhotos,
  getHomeVideos,
  getVideos,
  loginAdmin,
  logoutAdmin,
  notifyGalleryUpdated,
  notifyHomeVideosUpdated,
  notifyVideosUpdated,
  uploadGalleryPhotos,
} from '../services/galleryApi'
import {
  createGuruInterview,
  deleteGuruInterview,
  getGuruInterviews,
  notifyGuruInterviewsUpdated,
} from '../services/guruContentApi'
import { connectAdminNotifications } from '../services/adminRealtime'

const CATEGORIES = [
  { id: 'guru', label: 'Guru' },
  { id: 'online-classes', label: 'Online Classes' },
  { id: 'annathanam', label: 'Annathanam' },
  { id: 'others', label: 'Others' },
]

const MANAGER_TABS = [
  { id: 'photos', label: 'Photos', group: 'Media', icon: '▦' },
  { id: 'hero-images', label: 'Hero Slider', group: 'Media', icon: '▰' },
  { id: 'youtube', label: 'Gallery Videos', group: 'Media', icon: '▶' },
  { id: 'home-videos', label: 'Home Videos', group: 'Media', icon: '◉' },
  { id: 'guru-interviews', label: 'Guru’s Interviews', group: 'Media', icon: '◌' },
  { id: 'spiritual-image', label: 'Aadhi Nathar Image', group: 'Media', icon: '◆' },
  { id: 'quotes', label: 'Quotes', group: 'Content', icon: '“' },
  { id: 'ads', label: 'Ads', group: 'Content', icon: '✦' },
  { id: 'entry-popup', label: 'Entry Popup', group: 'Content', icon: '▤' },
  { id: 'activities', label: 'Upcoming Activities', group: 'Content', icon: '◷' },
  { id: 'contributions', label: 'Annathanam', group: 'Service', icon: '♡' },
  { id: 'donations', label: 'Donations', group: 'Payments', icon: '₹' },
  { id: 'bank-details', label: 'Bank Details', group: 'Payments', icon: '▣' },
  { id: 'classes', label: 'Upcoming Classes', group: 'Programs', icon: '◇' },
  { id: 'registrations', label: 'Registrations', group: 'Programs', icon: '✓' },
  { id: 'users', label: 'User', group: 'Accounts', icon: '♙' },
  { id: 'deeksha', label: 'Deeksha', group: 'Programs', icon: 'ॐ' },
  { id: 'feedback', label: 'Feedback', group: 'Community', icon: '♬' },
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
  const [activeManager, setActiveManager] = useState('photos')
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  const [isNavigationOpen, setIsNavigationOpen] = useState(false)
  const [activeCategory, setActiveCategory] = useState(CATEGORIES[0].id)
  const [photos, setPhotos] = useState([])
  const [selectedFiles, setSelectedFiles] = useState([])
  const [altText, setAltText] = useState({ en: '', ta: '' })
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const [notifications, setNotifications] = useState([])
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false)
  const [focusedRegistrationId, setFocusedRegistrationId] = useState('')
  const fileInputRef = useRef(null)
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
      const focusable = [...navigationRef.current.querySelectorAll('button')]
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

    const desktopQuery = window.matchMedia('(min-width: 981px)')
    const closeOnDesktop = () => {
      if (desktopQuery.matches) setIsNavigationOpen(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    desktopQuery.addEventListener('change', closeOnDesktop)

    return () => {
      document.body.classList.remove('admin-drawer-open')
      window.removeEventListener('keydown', handleKeyDown)
      desktopQuery.removeEventListener('change', closeOnDesktop)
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
    setFocusedRegistrationId(String(notification.registration.id))
    setActiveManager('registrations')
    window.requestAnimationFrame(() => document.getElementById('admin-registrations-title')?.scrollIntoView({ block: 'start' }))
  }

  useEffect(() => {
    const controller = new AbortController()
    getGalleryPhotos(activeCategory, controller.signal)
      .then((payload) => setPhotos(payload.photos))
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setMessage({ type: 'error', text: requestError.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [activeCategory])

  const handleUpload = async (event) => {
    event.preventDefault()
    if (selectedFiles.length === 0) return

    setIsUploading(true)
    setMessage({ type: '', text: '' })
    const formData = new FormData()
    formData.append('categoryId', activeCategory)
    formData.append('translations', JSON.stringify({ en: { alt: altText.en }, ta: { alt: altText.ta } }))
    selectedFiles.forEach((file) => formData.append('images', file))

    try {
      const payload = await uploadGalleryPhotos(formData)
      setPhotos((current) => [...payload.photos, ...current])
      notifyGalleryUpdated(activeCategory)
      setSelectedFiles([])
      setAltText({ en: '', ta: '' })
      if (fileInputRef.current) fileInputRef.current.value = ''
      setMessage({ type: 'success', text: `${payload.photos.length} photo${payload.photos.length === 1 ? '' : 's'} uploaded successfully.` })
    } catch (requestError) {
      setMessage({ type: 'error', text: requestError.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleDelete = async (photo) => {
    if (!window.confirm('Delete this photo permanently?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteGalleryPhoto(photo.id)
      setPhotos((current) => current.filter(({ id }) => id !== photo.id))
      notifyGalleryUpdated(activeCategory)
      setMessage({ type: 'success', text: 'Photo deleted.' })
    } catch (requestError) {
      setMessage({ type: 'error', text: requestError.message })
    }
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
            <span aria-hidden="true">☰</span><span>Menu</span>
          </button>
          <button
            className="admin-sidebar-toggle"
            type="button"
            aria-controls="admin-main-navigation"
            aria-expanded={!sidebarCollapsed}
            onClick={() => setSidebarCollapsed(collapsed => !collapsed)}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
              <rect x="2" y="4" width="20" height="16" rx="2" />
              <path d="M9 4v16" />
              <path d={sidebarCollapsed ? 'm14 9 3 3-3 3' : 'm17 9-3 3 3 3'} />
            </svg>
            {sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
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
                        <span><strong>New class registration</strong><small>{notification.registration.fullName} · {notification.registration.classTitle || 'General enquiry'}</small><time>{new Date(notification.registration.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</time></span>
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

      <section className="admin-dashboard__content" data-sidebar-collapsed={sidebarCollapsed}>
        <nav ref={navigationRef} id="admin-main-navigation" className={`admin-main-tabs${isNavigationOpen ? ' admin-main-tabs--open' : ''}`} aria-label="Site management">
          <div className="admin-main-tabs__heading">
            <strong>Site management</strong>
            <button className="admin-main-tabs__close" type="button" aria-label="Close admin navigation" onClick={() => {
              setIsNavigationOpen(false)
              navigationTriggerRef.current?.focus()
            }}>×</button>
          </div>
          {MANAGER_TABS.map((tab) => (
            <button
              type="button"
              className={activeManager === tab.id ? 'is-active' : ''}
              aria-pressed={activeManager === tab.id}
              key={tab.id}
              onClick={() => {
                setActiveManager(tab.id)
                if (!isNavigationOpen) window.scrollTo({ top: 0, behavior: 'instant' })
                setIsNavigationOpen(false)
                if (isNavigationOpen) navigationTriggerRef.current?.focus()
              }}
            >
              <span className="admin-main-tabs__icon" aria-hidden="true">{tab.icon}</span>
              <span className="admin-main-tabs__copy">
                <strong>{tab.label}</strong>
              </span>
            </button>
          ))}
        </nav>

        <div className="admin-dashboard__workspace">
        <div className="admin-dashboard__intro">
          <div>
            <p className="section-kicker">Site administration</p>
            <h1>{MANAGER_TABS.find((tab) => tab.id === activeManager)?.label}</h1>
          </div>
        </div>

        {activeManager === 'photos' && <>
        <nav className="admin-category-tabs" aria-label="Photo categories">
          {CATEGORIES.map((category) => (
            <button
              type="button"
              className={category.id === activeCategory ? 'is-active' : ''}
              aria-pressed={category.id === activeCategory}
              key={category.id}
              onClick={() => {
                setIsLoading(true)
                setActiveCategory(category.id)
                setSelectedFiles([])
                setMessage({ type: '', text: '' })
                if (fileInputRef.current) fileInputRef.current.value = ''
              }}
            >
              {category.label}
            </button>
          ))}
        </nav>

        <form className="admin-upload" onSubmit={handleUpload}>
          <div className="admin-upload__heading">
            <div>
              <p className="section-kicker">Add new photos</p>
              <h2>{CATEGORIES.find(({ id }) => id === activeCategory)?.label}</h2>
            </div>
            <p>JPG, PNG or WebP. Up to 20 images at once, 10 MB each.</p>
          </div>
          <div className="admin-upload__fields">
            <label className="admin-file-picker">
              <span>{selectedFiles.length > 0 ? `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose images'}</span>
              <input
                ref={fileInputRef}
                type="file"
                name="images"
                accept="image/jpeg,image/png,image/webp"
                multiple
                required
                onChange={(event) => setSelectedFiles(Array.from(event.target.files ?? []))}
              />
            </label>
            <label className="admin-alt-field"><span>Image description (English)</span><input value={altText.en} maxLength="240" onChange={(event) => setAltText((value) => ({ ...value, en: event.target.value }))} /></label>
            <label className="admin-alt-field"><span>பட விளக்கம் (தமிழ்)</span><input value={altText.ta} maxLength="240" onChange={(event) => setAltText((value) => ({ ...value, ta: event.target.value }))} /></label>
            <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || selectedFiles.length === 0}>
              {isUploading ? 'Uploading…' : 'Upload photos'}
            </button>
          </div>
        </form>

        {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

        <section className="admin-photo-list" aria-live="polite">
          <div className="admin-photo-list__heading">
            <h2>Uploaded photos</h2>
            <span>{photos.length} total</span>
          </div>
          {isLoading ? (
            <p className="admin-empty-state">Loading photos…</p>
          ) : photos.length > 0 ? (
            <div className="admin-photo-grid">
              {photos.map((photo) => (
                <article className="admin-photo-card" key={photo.id}>
                  <img src={photo.src} alt={photo.alt} loading="lazy" />
                  <div className="admin-photo-card__details">
                    <p>{photo.alt}</p>
                    <button type="button" onClick={() => handleDelete(photo)}>Delete</button>
                    <AdminTranslationsEditor item={photo} resource="photos" fields={[{ key: 'alt', label: 'Image description', maxLength: 240 }]} onSaved={(updated) => { setPhotos((current) => current.map((entry) => entry.id === updated.id ? updated : entry)); notifyGalleryUpdated(activeCategory) }} />
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <p className="admin-empty-state">No admin-uploaded photos in this category yet.</p>
          )}
        </section>
        </>}

        {activeManager === 'hero-images' && <AdminHeroImagesManager />}

        {activeManager === 'youtube' && (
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
        )}

        {activeManager === 'home-videos' && (
          <AdminVideoManager
            sectionId="admin-home-videos-title"
            kicker="Homepage feature"
            heading="Add homepage video"
            description="Add up to four YouTube videos shown directly below the homepage quote. This list is separate from the video gallery."
            emptyMessage="No homepage videos have been added yet."
            limit={4}
            loadVideos={getHomeVideos}
            addVideo={createHomeVideo}
            removeVideo={deleteHomeVideo}
            notifyUpdated={notifyHomeVideosUpdated}
            deleteConfirmation="Remove this video from the homepage?"
          />
        )}

        {activeManager === 'guru-interviews' && (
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
        )}

        {activeManager === 'spiritual-image' && <AdminSpiritualImageManager />}

        {activeManager === 'quotes' && <AdminQuotesManager />}

        {activeManager === 'ads' && <AdminAdsManager />}
        {activeManager === 'entry-popup' && <AdminEntryPopupManager />}
        {activeManager === 'activities' && <AdminActivitiesManager />}
        {activeManager === 'contributions' && <AdminContributionsManager />}
        {activeManager === 'donations' && <AdminDonationsManager />}
        {activeManager === 'bank-details' && <AdminBankDetailsManager />}
        {activeManager === 'classes' && <AdminClassesManager />}

        {activeManager === 'registrations' && <AdminSubmissionsPanel kind="registrations" focusRegistrationId={focusedRegistrationId} key={focusedRegistrationId || 'registrations'} />}
        {activeManager === 'users' && <AdminUsersManager />}
        {activeManager === 'deeksha' && <AdminDeekshaManager />}
        {activeManager === 'feedback' && <AdminFeedbackManager />}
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
  return <AdminDashboard admin={admin} onLogout={handleLogout} />
}
