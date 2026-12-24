import { useLanguage } from '../../i18n/useLanguage'
import { UserAuthPage } from '../../pages/UserAuthPage'

export function RegistrationAccess({ access, children }) {
  const { t } = useLanguage()
  if (access.mode === 'loading') return <p role="status">{t('access.checking')}</p>
  if (access.mode === 'error') return <p role="alert">{access.error}</p>
  if (access.mode === 'choose') {
    return <UserAuthPage mode="login" onGuest={access.onGuest} onSignedIn={access.onSignedIn} />
  }
  return children
}
