import { useState } from 'react'
import { MenuIcon } from '../components/common/MenuIcon'
import { useLanguage } from '../i18n/useLanguage'

export function FoundationPrinciplesSection() {
  const { t } = useLanguage()
  const principles = t('principles')
  const names = principles.items.map(({ name }) => name).join(' • ')
  const [paused, setPaused] = useState(false)
  const controlLabel = paused ? principles.resume : principles.pause

  return (
    <section className="principles section-padding" aria-labelledby="principles-title">
      <h2 id="principles-title">{principles.title}</h2>
      <div className="principles__names">
        <div className="principles__window">
          <div className="principles__track" data-paused={paused}>
            {/* Two identical halves keep the loop seamless at the widest size. */}
            {Array.from({ length: 6 }, (_, index) => (
              <span key={index} aria-hidden={index !== 0}>
                {names}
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
