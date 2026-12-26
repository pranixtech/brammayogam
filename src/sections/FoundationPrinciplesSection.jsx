import { useState } from 'react'
import { MenuIcon } from '../components/common/MenuIcon'
import { TRANSLATIONS } from '../i18n/translations'
import { useLanguage } from '../i18n/useLanguage'

const names = {
  en: TRANSLATIONS.en.principles.items.map(item => item.name).join(' • '),
  ta: TRANSLATIONS.ta.principles.items.map(item => item.name).join(' • '),
  'ta-Latn': 'Dharmam • Thavam • Sivam',
}

export function FoundationPrinciplesSection() {
  const { t, language } = useLanguage()
  const principles = t('principles')
  const order = language === 'ta' ? ['ta', 'ta-Latn', 'en'] : ['en', 'ta', 'ta-Latn']
  const [paused, setPaused] = useState(false)
  const controlLabel = paused ? principles.resume : principles.pause

  return (
    <section className="principles section-padding" aria-labelledby="principles-title">
      <h2 id="principles-title">{principles.title}</h2>
      <div className="principles__names">
        <div className="principles__window">
          <div className="principles__track" data-paused={paused}>
            {/* Two identical halves keep the loop seamless at the widest size. */}
            {[...order, ...order].map((lang, index) => (
              <span key={index} lang={lang} aria-hidden={index >= order.length}>
                {names[lang]}
                <MenuIcon name="purpose" />
              </span>
            ))}
          </div>
        </div>
        <button type="button" aria-label={controlLabel} title={controlLabel} onClick={() => setPaused(value => !value)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d={paused ? 'M4 2 14 8 4 14Z' : 'M3 2h3.5v12H3zm6.5 0H13v12H9.5z'} />
          </svg>
        </button>
      </div>
      <p>
        {principles.intro} {principles.belief}{' '}
        {principles.items.map(({ name, meaning }) => (
          <span key={name}><strong>{name}</strong> – {meaning} </span>
        ))}
        {principles.commitment} <strong>{principles.motto}</strong>
      </p>
    </section>
  )
}
