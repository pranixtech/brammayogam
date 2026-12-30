import { PersonalClassesPage } from '../pages/PersonalClassesPage'
import { StaffPage } from '../pages/StaffPage'
import { useEffect, useState } from 'react'
import { Navigate, Route, Routes, useLocation, useMatch } from 'react-router-dom'
import { Footer } from '../components/layout/Footer'
import { Header } from '../components/layout/Header'
import { DivineMusicButton } from '../components/common/DivineMusicButton'
import { WhatsAppButton } from '../components/common/WhatsAppButton'
import { RequireUser } from '../components/common/RequireUser'
import { ClassBanner } from '../components/common/ClassBanner'
import { SiteEntryPopup } from '../components/common/SiteEntryPopup'
import { getEntryPopup } from '../services/entryPopupApi'
import { ComingSoonPage } from '../pages/ComingSoonPage'
import { AdminPage } from '../pages/AdminPage'
import { AppointmentPage } from '../pages/AppointmentPage'
import { BioPage } from '../pages/BioPage'
import { FeedbackPage } from '../pages/FeedbackPage'
import { DeekshaPage } from '../pages/DeekshaPage'
import { HomePage } from '../pages/HomePage'
import { PhotosPage } from '../pages/PhotosPage'
import { RegistrationPage } from '../pages/RegistrationPage'
import { ClassRecordingsPage } from '../pages/ClassRecordingsPage'
import { VideosPage } from '../pages/VideosPage'
import { YogamPage } from '../pages/YogamPage'
import { LegalPage } from '../pages/LegalPage'
import { UserAuthPage } from '../pages/UserAuthPage'
import { UserDashboardPage } from '../pages/UserDashboardPage'
import { privacyPolicy, refundPolicy, termsAndConditions } from '../data/legalPolicies'
import { useLanguage } from '../i18n/useLanguage'

const PAGE_TITLE_KEYS = {
  '/personal-classes': 'personal',
  '/class-recordings': 'recordings',
  '/class': 'class', '/registration': 'registration', '/appointment': 'appointment', '/feedback': 'feedback', '/deeksha': 'deeksha',
  '/book': 'book', '/photos': 'photos', '/videos': 'videos', '/yogam': 'yogam', '/bio': 'bio',
}

const LEGAL_PAGE_TITLES = {
  '/privacy-policy': 'Privacy Policy',
  '/terms-and-conditions': 'Terms & Conditions',
  '/refund-and-cancellation-policy': 'Refund & Cancellation Policy',
}

const AUTH_PAGE_TITLES = {
  '/login': 'Login',
  '/register': 'Create account',
  '/reset-password': 'Set password',
  '/dashboard': 'My dashboard',
}

export default function App() {
  const { hash, pathname } = useLocation()
  const { language, t } = useLanguage()
  const page = pathname.replace(/\/+$/, '') || '/'
  const staffMatch = useMatch('/staff/*')
  const isAdminPage = Boolean(useMatch('/admin/*')) || Boolean(staffMatch)
  const [featured, setFeatured] = useState(null)

  useEffect(() => {
    if (isAdminPage) return
    const controller = new AbortController()
    getEntryPopup(controller.signal)
      .then(({ popup }) => {
        setFeatured(popup && { ...popup, href: `/registration?classId=${encodeURIComponent(popup.classId)}` })
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setFeatured(null)
      })
    return () => controller.abort()
  }, [isAdminPage])

  useEffect(() => {
    if (pathname.startsWith('/staff')) document.title = 'Staff | Brahmam Foundation'
    else if (isAdminPage) document.title = 'Admin | Brahmam Foundation'
    else if (pathname === '/') document.title = language === 'ta' ? 'பிரம்மம் அறக்கட்டளை | அகப்பயணப் பாதை' : 'Brahmam Foundation | The Inward Path'
    else if (LEGAL_PAGE_TITLES[pathname]) document.title = `${LEGAL_PAGE_TITLES[pathname]} | Brahmam Foundation`
    else if (AUTH_PAGE_TITLES[pathname]) document.title = `${AUTH_PAGE_TITLES[pathname]} | Brahmam Foundation`
    else document.title = `${t(`navigation.${PAGE_TITLE_KEYS[pathname]}`)} | ${language === 'ta' ? 'பிரம்மம் அறக்கட்டளை' : 'Brahmam Foundation'}`

    if (hash) {
      window.requestAnimationFrame(() => {
        document.getElementById(hash.slice(1))?.scrollIntoView()
      })
      return
    }

    window.scrollTo({ top: 0, left: 0, behavior: 'auto' })
  }, [hash, isAdminPage, language, pathname, t])

  return (
    <div className="site-shell">
      {!isAdminPage && <Header forceSolid={pathname !== '/'} />}
      <main className={page === '/' ? 'home-page' : undefined}>
        {!isAdminPage && page !== '/' && page !== '/registration' && <ClassBanner key={page} featured={featured} />}
        <Routes>
          <Route path="/" element={<HomePage hash={hash} featured={featured} />} />
          <Route path="/bio" element={<BioPage />} />
          <Route path="/class" element={<ComingSoonPage titleKey="class" action={{ href: '/registration', labelKey: 'comingSoon.register' }} />} />
          <Route path="/registration" element={<RegistrationPage />} />
          <Route path="/personal-classes" element={<RequireUser><PersonalClassesPage /></RequireUser>} />
          <Route path="/class-recordings" element={<RequireUser googleOnly><ClassRecordingsPage /></RequireUser>} />
          <Route path="/appointment" element={<AppointmentPage />} />
          <Route path="/login" element={<UserAuthPage key="login" mode="login" />} />
          <Route path="/register" element={<UserAuthPage key="register" mode="register" />} />
          <Route path="/reset-password" element={<UserAuthPage key="reset" mode="reset" />} />
          <Route path="/dashboard" element={<UserDashboardPage />} />
          <Route path="/feedback" element={<FeedbackPage />} />
          <Route path="/deeksha" element={<DeekshaPage />} />
          <Route path="/book" element={<ComingSoonPage titleKey="book" />} />
          <Route path="/photos" element={<PhotosPage />} />
          <Route path="/videos" element={<VideosPage />} />
          <Route path="/yogam" element={<YogamPage />} />
          <Route path="/privacy-policy" element={<LegalPage policy={privacyPolicy} />} />
          <Route path="/terms-and-conditions" element={<LegalPage policy={termsAndConditions} />} />
          <Route path="/refund-and-cancellation-policy" element={<LegalPage policy={refundPolicy} />} />
          <Route path="/staff/*" element={<StaffPage />} />
          <Route path="/admin/*" element={<AdminPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {!isAdminPage && <Footer />}
      {!isAdminPage && (
        <div className="floating-actions">
          <DivineMusicButton />
          <WhatsAppButton />
        </div>
      )}
      {!isAdminPage && featured?.image && <SiteEntryPopup key={featured.updatedAt} featured={featured} />}
    </div>
  )
}
