import { useId, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Delta from 'quill-delta'
import { localizedValue } from '../i18n/localizedContent'
import { useLanguage } from '../i18n/useLanguage'

function BenefitText({ insert, attributes = {} }) {
  let text = insert
  if (attributes.bold) text = <strong>{text}</strong>
  if (attributes.italic) text = <em>{text}</em>
  if (attributes.underline) text = <u>{text}</u>
  if (attributes.strike) text = <s>{text}</s>
  return text
}

// Render only supported formatting, without loading Quill on the registration page.
function ClassBenefit({ value }) {
  if (typeof value === 'string') return value
  const blocks = []
  new Delta(value.ops).eachLine((line, { list }, index) => {
    const content = line.ops.length
      ? line.ops.map((op, i) => <BenefitText key={i} {...op} />)
      : <br />
    if (list) {
      if (blocks.at(-1)?.list !== list) blocks.push({ list, items: [] })
      blocks.at(-1).items.push(<li key={index}>{content}</li>)
    } else {
      blocks.push({ content })
    }
  })
  return blocks.map(({ list, items, content }, index) => {
    if (list === 'ordered') return <ol key={index}>{items}</ol>
    if (list === 'bullet') return <ul key={index}>{items}</ul>
    return <div key={index}>{content}</div>
  })
}

function BenefitsIcon() {
  return (
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="m10 4 2.4 6.6L19 13l-6.6 2.4L10 22l-2.4-6.6L1 13l6.6-2.4L10 4Z" />
      <path d="m19 1 1.1 2.9L23 5l-2.9 1.1L19 9l-1.1-2.9L15 5l2.9-1.1L19 1Z" />
    </svg>
  )
}

function BenefitsDialog({ title, benefits, onDismiss }) {
  const { t, language } = useLanguage()
  const ref = useRef(null)
  const titleId = useId()

  useLayoutEffect(() => {
    const dialog = ref.current
    dialog.showModal()
    return () => dialog.close()
  }, [])

  return createPortal(
    <dialog
      ref={ref}
      className="class-benefits-dialog"
      lang={language}
      aria-labelledby={`${titleId}-label ${titleId}`}
      onCancel={onDismiss}
      onClick={event => { if (event.target === event.currentTarget) onDismiss() }}
      onKeyDown={event => {
        // Escape should leave an underlying poster preview open.
        if (event.key === 'Escape') event.stopPropagation()
      }}
    >
      <header>
        <span id={`${titleId}-label`}><BenefitsIcon />{t('forms.classBenefits')}</span>
        <button type="button" aria-label={t('forms.close')} onClick={onDismiss}>×</button>
      </header>
      <div className="class-benefits" tabIndex={0} role="region" aria-labelledby={titleId}>
        <h2 id={titleId}>{title}</h2>
        <ul>
          {benefits.map((value, index) => <li key={index}><ClassBenefit value={value} /></li>)}
        </ul>
      </div>
    </dialog>,
    document.body,
  )
}

export function ClassBenefitsButton({ item }) {
  const { t, language } = useLanguage()
  const [open, setOpen] = useState(false)
  const benefits = localizedValue(item, 'benefits', language)
  if (!Array.isArray(benefits) || !benefits.length) return null
  const title = localizedValue(item, 'title', language)
  const label = t('forms.viewBenefits')
  return (
    <>
      <button
        type="button"
        className="class-benefits-button"
        aria-haspopup="dialog"
        aria-label={`${label} — ${title}`}
        onClick={() => setOpen(true)}
      >
        <BenefitsIcon />
        {label}
        <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open && <BenefitsDialog title={title} benefits={benefits} onDismiss={() => setOpen(false)} />}
    </>
  )
}
