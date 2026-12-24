import { useLanguage } from '../../i18n/useLanguage'
import whatsappIcon from '../../assets/social/whatsapp.jpeg'

const WHATSAPP_URL = 'https://wa.me/919514313331'
const WHATSAPP_COMMUNITY_URL = 'https://chat.whatsapp.com/FbKK9dVT6FHGmmjckBomNf'

export function WhatsAppCommunityLink({ className = '', showIcon = false }) {
  const { t } = useLanguage()
  return (
    <a
      className={`social-community-link ${className}`.trim()}
      href={WHATSAPP_COMMUNITY_URL}
      target="_blank"
      rel="noreferrer"
    >
      {showIcon && <img src={whatsappIcon} width="18" height="18" alt="" />}
      {t('whatsapp.community')}
    </a>
  )
}

export function WhatsAppButton() {
  const { t } = useLanguage()
  const label = t('whatsapp.label')

  return (
    <a
      className="whatsapp-fab"
      href={WHATSAPP_URL}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      title={label}
    >
      <img src={whatsappIcon} alt="" aria-hidden="true" />
    </a>
  )
}
