import { useLanguage } from '../i18n/useLanguage'

export function FoundationPrinciplesSection() {
  const { t } = useLanguage()
  const principles = t('principles')

  return (
    <section className="principles section-padding" aria-labelledby="principles-title">
      <h2 id="principles-title">{principles.title}</h2>
      <div className="principles__names">{principles.items.map(({ name }) => name).join(' • ')}</div>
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
