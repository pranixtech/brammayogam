import { useEffect, useState } from 'react'
import {
  deleteSpiritualSlide,
  getSpiritualImage,
  notifySpiritualImageUpdated,
  restoreDefaultSpiritualImage,
  saveSpiritualSlide,
} from '../../services/spiritualImageApi'

function SlideEditor({ slide, busy, onSave, onRemove }) {
  const [preview, setPreview] = useState('')
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview) }, [preview])

  function submit(event) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const payload = new FormData()
    if (form.get('image')?.size) payload.append('image', form.get('image'))
    payload.append('translations', JSON.stringify({
      en: { title: form.get('title-en'), description: form.get('en') },
      ta: { title: form.get('title-ta'), description: form.get('ta') },
    }))
    onSave(payload)
  }

  return (
    <form className="admin-upload admin-spiritual-description" onSubmit={submit}>
      <div className="admin-upload__heading">
        <h2>{slide ? 'Edit slide' : 'New slide'}</h2>
        <p>The image and its description appear together on the homepage.</p>
      </div>
      <fieldset disabled={busy} className="spiritual-editor">
        <div className="spiritual-editor__image">
          {(preview || slide) && <img src={preview || slide.image} alt="Slide preview" />}
          <label>{slide ? 'Replace image (optional)' : 'Slide image'}
            <input type="file" name="image" accept="image/jpeg,image/png,image/webp" required={!slide}
              onChange={event => setPreview(event.target.files[0] ? URL.createObjectURL(event.target.files[0]) : '')} />
            <small>JPG, PNG or WebP · up to 10 MB</small>
          </label>
        </div>
        <div className="admin-i18n-grid">
          {['en', 'ta'].map(lang => (
            <label key={lang}>
              <span>{lang === 'en' ? 'English title' : 'தமிழ் தலைப்பு'}</span>
              <input name={`title-${lang}`} lang={lang} maxLength={120}
                defaultValue={slide?.translations?.[lang]?.title || ''} />
            </label>
          ))}
        </div>
        <small>Enter both titles or leave both blank for automatic headings on Aadhi Nathar and Sri Aadhi Ammai slides.</small>
        <div className="admin-i18n-grid">
          {['en', 'ta'].map(lang => (
            <label key={lang}>
              <span>{lang === 'en' ? 'English description' : 'தமிழ் விளக்கம்'}</span>
              <textarea name={lang} lang={lang} required minLength={20} maxLength={5000} rows={9}
                defaultValue={slide?.translations?.[lang]?.description ?? slide?.description ?? ''} />
            </label>
          ))}
        </div>
        <small>20–5,000 characters per language</small>
        <div className="spiritual-editor__actions">
          <button className="admin-button admin-button--primary" type="submit">{busy ? 'Saving…' : 'Save slide'}</button>
          {slide && !slide.isDefault && <button type="button" className="admin-button admin-button--quiet" onClick={onRemove}>
            {slide.id === 1 ? 'Restore original image' : 'Delete slide'}
          </button>}
        </div>
      </fieldset>
    </form>
  )
}

export function AdminSpiritualImageManager() {
  const [slides, setSlides] = useState([])
  const [id, setId] = useState(1)
  const [message, setMessage] = useState(null)
  const [busy, setBusy] = useState(false)
  const selected = slides.find(item => item.id === id)

  useEffect(() => {
    const controller = new AbortController()
    getSpiritualImage(controller.signal)
      .then(data => setSlides(data.slides || [data.spiritualImage]))
      .catch(error => {
        if (!controller.signal.aborted) setMessage({ type: 'error', text: error.message })
      })
    return () => controller.abort()
  }, [])

  async function update(action, success) {
    setBusy(true)
    setMessage(null)
    try {
      const result = await action()
      const saved = result?.spiritualImage
      const remaining = slides.filter(item => item.id !== id)
      if (saved) remaining.push(saved)
      setSlides(remaining.sort((a, b) => a.id - b.id))
      setId(saved?.id ?? 1)
      notifySpiritualImageUpdated()
      setMessage({ type: 'success', text: success })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setBusy(false)
    }
  }

  function remove() {
    if (id === 1) {
      if (window.confirm('Restore the original image and keep the saved descriptions?')) {
        update(restoreDefaultSpiritualImage, 'Original image restored.')
      }
    } else if (window.confirm('Delete this slide and both descriptions?')) {
      update(() => deleteSpiritualSlide(id), 'Slide deleted.')
    }
  }

  return (
    <div>
      <div className="spiritual-editor__actions">
        {slides.map((item, index) => (
          <button key={item.id} type="button" className="admin-button admin-button--quiet" aria-pressed={id === item.id}
            disabled={busy} onClick={() => { setId(item.id); setMessage(null) }}>Slide {index + 1}</button>
        ))}
        {slides.length > 0 && slides.length < 3 && <button type="button" className="admin-button admin-button--quiet"
          aria-pressed={!id} disabled={busy} onClick={() => { setId(null); setMessage(null) }}>+ Add slide</button>}
        {slides.length > 0 && <small>{slides.length} of 3 slides</small>}
      </div>
      {message && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}
      {slides.length ? <SlideEditor key={`${id}-${selected?.updatedAt}`} slide={selected} busy={busy} onRemove={remove}
        onSave={payload => update(() => saveSpiritualSlide(id, payload), 'Slide saved.')} />
        : !message && <p role="status">Loading slides…</p>}
    </div>
  )
}
