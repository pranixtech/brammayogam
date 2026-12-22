import { useLanguage } from '../i18n/useLanguage'

export function FoundationPrinciplesSection() {
  const { t } = useLanguage()
  const principles = t('principles')

  return (
    <section className="principles section-padding" aria-labelledby="principles-title">
      <h2 id="principles-title">{principles.title}</h2>
      <p className="principles__names">{principles.items.map(({ name }) => name).join(' • ')}</p>
      <p>{principles.intro}</p>
      <p>{principles.belief}</p>
      <div className="principles__items">
        {principles.items.map(({ name, meaning }) => (
          <p key={name}><strong>{name}</strong> – {meaning}</p>
        ))}
      </div>
      <p>{principles.commitment}</p>
      <p className="principles__motto">{principles.motto}</p>
    </section>
  )
}
