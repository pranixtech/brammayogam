import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { editableValue } from '../../i18n/localizedContent'
import {
  deleteUpcomingClass,
  getAdminUpcomingClasses,
  notifyUpcomingClassesUpdated,
  updateUpcomingClass,
  uploadUpcomingClass,
} from '../../services/classesApi'

const BenefitRichEditor = lazy(() => import('./BenefitRichEditor'))

function classCopy(item) {
  const english = item?.translations?.en?.benefits || []
  const tamil = item?.translations?.ta?.benefits || []
  return {
    en: editableValue(item, 'title', 'en'),
    ta: editableValue(item, 'title', 'ta'),
    benefits: english.map((en, index) => ({ id: index, en, ta: tamil[index] || '' })),
  }
}

function translationsFor({ en, ta, benefits }) {
  return JSON.stringify({
    en: { title: en, benefits: benefits.map(row => row.en) },
    ta: { title: ta, benefits: benefits.map(row => row.ta) },
  })
}

function hasText(value) {
  return typeof value === 'string' ? Boolean(value.trim()) : value.ops.some(op => op.insert.trim())
}

function completeBenefits(rows) {
  return rows.every(row => hasText(row.en) && hasText(row.ta))
}

function BenefitEditor({ rows, onChange, disabled }) {
  const update = (index, language, value) => {
    onChange(rows.map((row, i) => i === index ? { ...row, [language]: value } : row))
  }
  return (
    <fieldset className="admin-benefits" disabled={disabled}>
      <legend>Class benefits · வகுப்பின் பலன்கள்</legend>
      {rows.map((row, index) => (
        <div className="admin-benefits__row" key={row.id}>
          <div className="admin-benefits__heading">
            <strong>Benefit {index + 1}</strong>
            <button type="button" aria-label={`Remove benefit ${index + 1}`} onClick={() => onChange(rows.filter((_, i) => i !== index))}>Remove</button>
          </div>
          <div className="admin-i18n-grid">
            <Suspense fallback={<span>Loading editors…</span>}>
              {['en', 'ta'].map(lang => (
                <BenefitRichEditor key={lang} lang={lang} number={index + 1} value={row[lang]}
                  disabled={disabled} onChange={value => update(index, lang, value)} />
              ))}
            </Suspense>
          </div>
        </div>
      ))}
      {!completeBenefits(rows) && <small>Fill in both languages or remove the incomplete benefit.</small>}
      <button className="admin-benefits__add" type="button" disabled={rows.length >= 30} onClick={() => onChange([...rows, { id: crypto.randomUUID(), en: '', ta: '' }])}>
        + Add benefit {rows.length > 0 && `(${rows.length}/30)`}
      </button>
    </fieldset>
  )
}

export function AdminClassesManager() {
  const [classes, setClasses] = useState([])
  const [titles, setTitles] = useState(() => classCopy())
  const [meetingUrl, setMeetingUrl] = useState('')
  const [feeAmount, setFeeAmount] = useState('')
  const [feeUsd, setFeeUsd] = useState('')
  const [nonRefundable, setNonRefundable] = useState(false)
  const [meetingLinks, setMeetingLinks] = useState({})
  const [feeSettings, setFeeSettings] = useState({})
  const [classTitles, setClassTitles] = useState({})
  const [replacementImages, setReplacementImages] = useState({})
  const [file, setFile] = useState(null)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const [savingClassId, setSavingClassId] = useState('')
  const fileInput = useRef(null)
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])

  useEffect(() => {
    const controller = new AbortController()
    getAdminUpcomingClasses(controller.signal)
      .then((payload) => {
        setClasses(payload.classes)
        setClassTitles(Object.fromEntries(payload.classes.map(item => [item.id, classCopy(item)])))
        setMeetingLinks(Object.fromEntries(payload.classes.map((item) => [item.id, item.meetingUrl || ''])))
        setFeeSettings(Object.fromEntries(payload.classes.map((item) => [item.id, {
          feeAmount: item.feeAmount == null ? '' : String(item.feeAmount),
          feeUsd: item.feeUsd == null ? '' : String(item.feeUsd),
          nonRefundable: item.nonRefundable,
        }])))
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setMessage({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const handleUpload = async (event) => {
    event.preventDefault()
    if (!file || !titles.en.trim() || !titles.ta.trim() || !feeAmount || classes.length >= 10) return
    const formData = new FormData()
    formData.append('translations', translationsFor(titles))
    formData.append('meetingUrl', meetingUrl.trim())
    formData.append('feeAmount', feeAmount)
    formData.append('feeUsd', feeUsd)
    formData.append('nonRefundable', String(nonRefundable))
    formData.append('image', file)
    setIsUploading(true)
    setMessage({ type: '', text: '' })
    try {
      const { upcomingClass } = await uploadUpcomingClass(formData)
      setClasses((current) => [upcomingClass, ...current])
      setClassTitles((current) => ({ ...current, [upcomingClass.id]: classCopy(upcomingClass) }))
      setMeetingLinks((current) => ({ ...current, [upcomingClass.id]: upcomingClass.meetingUrl || '' }))
      setFeeSettings((current) => ({ ...current, [upcomingClass.id]: {
        feeAmount: String(upcomingClass.feeAmount),
        feeUsd: upcomingClass.feeUsd == null ? '' : String(upcomingClass.feeUsd),
        nonRefundable: upcomingClass.nonRefundable,
      } }))
      setTitles(classCopy())
      setMeetingUrl('')
      setFeeAmount('')
      setFeeUsd('')
      setNonRefundable(false)
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      notifyUpcomingClassesUpdated()
      setMessage({ type: 'success', text: 'Upcoming class added.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  const savePublishedClass = async (item) => {
    const settings = feeSettings[item.id]
    const updatedTitles = classTitles[item.id]
    if (!updatedTitles?.en?.trim() || !updatedTitles?.ta?.trim() || !settings?.feeAmount) return
    const formData = new FormData()
    formData.append('translations', translationsFor(updatedTitles))
    formData.append('meetingUrl', meetingLinks[item.id] ?? '')
    formData.append('feeAmount', settings.feeAmount)
    formData.append('feeUsd', settings.feeUsd ?? '')
    formData.append('nonRefundable', String(settings.nonRefundable))
    if (replacementImages[item.id]) formData.append('image', replacementImages[item.id])
    setMessage({ type: '', text: '' })
    setSavingClassId(item.id)
    try {
      const { upcomingClass } = await updateUpcomingClass(item.id, formData)
      setClasses((current) => current.map((entry) => entry.id === item.id ? upcomingClass : entry))
      setClassTitles((current) => ({ ...current, [item.id]: classCopy(upcomingClass) }))
      setMeetingLinks((current) => ({ ...current, [item.id]: upcomingClass.meetingUrl || '' }))
      setFeeSettings((current) => ({ ...current, [item.id]: {
        feeAmount: String(upcomingClass.feeAmount),
        feeUsd: upcomingClass.feeUsd == null ? '' : String(upcomingClass.feeUsd),
        nonRefundable: upcomingClass.nonRefundable,
      } }))
      setReplacementImages((current) => ({ ...current, [item.id]: null }))
      notifyUpcomingClassesUpdated()
      setMessage({ type: 'success', text: `${upcomingClass.title} updated successfully.` })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setSavingClassId('')
    }
  }

  const handleDelete = async (item) => {
    if (!window.confirm(`Delete “${item.title}” from Upcoming Classes and remove its meeting link? Registrations and payment records will be kept.`)) return
    setMessage({ type: '', text: '' })
    try {
      await deleteUpcomingClass(item.id)
      setClasses((current) => current.filter(({ id }) => id !== item.id))
      setClassTitles((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== item.id)))
      setReplacementImages((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== item.id)))
      notifyUpcomingClassesUpdated()
      setMessage({ type: 'success', text: 'Upcoming class deleted.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  const limitReached = classes.length >= 10
  return (
    <div className="admin-classes">
      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div>
            <p className="section-kicker">Registration choices</p>
            <h2>Upcoming Classes</h2>
          </div>
          <p>Publish up to 10 classes. Optional benefits appear on the registration page in the visitor’s language.</p>
        </div>
        {limitReached && <p className="admin-capacity-note">All 10 class slots are filled. Delete one before adding another.</p>}
        <div className="admin-activities__fields">
          <fieldset className="admin-i18n-panel"><legend>English</legend><label><span>Class title *</span><input value={titles.en} maxLength={120} required onChange={(event) => setTitles((value) => ({ ...value, en: event.target.value }))} /></label></fieldset>
          <fieldset className="admin-i18n-panel"><legend>தமிழ்</legend><label><span>வகுப்பு தலைப்பு *</span><input value={titles.ta} maxLength={120} required onChange={(event) => setTitles((value) => ({ ...value, ta: event.target.value }))} /></label></fieldset>
          <BenefitEditor rows={titles.benefits} disabled={isUploading} onChange={benefits => setTitles(current => ({ ...current, benefits }))} />
          <label className="admin-activities__field">
            <span>Zoom / Google Meet link <small>(optional)</small></span>
            <input value={meetingUrl} inputMode="url" placeholder="https://meet.google.com/..." onChange={(event) => setMeetingUrl(event.target.value)} />
          </label>
          <label className="admin-activities__field">
            <span>Class fee (₹)</span>
            <input type="number" min="1" max="500000" step="0.01" value={feeAmount} required placeholder="999" onChange={(event) => setFeeAmount(event.target.value)} />
          </label>
          <label className="admin-activities__field"><span>International fee (USD) <small>optional; enables USD checkout</small></span><input type="number" min="1" max="500000" step="0.01" value={feeUsd} placeholder="25.00" onChange={(event) => setFeeUsd(event.target.value)} /></label>
          <label className="admin-classes__refund-option">
            <input type="checkbox" checked={nonRefundable} onChange={(event) => setNonRefundable(event.target.checked)} />
            <span>Non-refundable fee</span>
          </label>
          <label className="admin-activities__field admin-activities__file">
            <span>Class image</span>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
            <small>JPG, PNG or WebP · up to 10 MB</small>
          </label>
        </div>
        {previewUrl && (
          <figure className="admin-class-preview">
            <img src={previewUrl} alt="Selected class preview" />
            <figcaption>
              <strong>Image preview</strong>
              <span>{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</span>
            </figcaption>
          </figure>
        )}
        <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || limitReached || !file || !titles.en.trim() || !titles.ta.trim() || !completeBenefits(titles.benefits) || !feeAmount}>
          {isUploading ? 'Uploading…' : 'Add class'}
        </button>
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Published classes</h2><span>{classes.length} / 10</span></div>
        {isLoading ? <p className="admin-empty-state">Loading classes…</p> : classes.length ? (
          <div className="admin-classes__grid">
            {classes.map((item) => (
              <article className="admin-classes__card" key={item.id}>
                <img src={item.image} alt="" loading="lazy" />
                <div>
                  <div className="admin-i18n-grid">
                    <label className="admin-classes__meeting-link"><span>English title</span><input value={classTitles[item.id]?.en ?? ''} maxLength="120" onChange={(event) => setClassTitles((current) => ({ ...current, [item.id]: { ...current[item.id], en: event.target.value } }))} /></label>
                    <label className="admin-classes__meeting-link"><span>தமிழ் தலைப்பு</span><input value={classTitles[item.id]?.ta ?? ''} maxLength="120" onChange={(event) => setClassTitles((current) => ({ ...current, [item.id]: { ...current[item.id], ta: event.target.value } }))} /></label>
                  </div>
                  <BenefitEditor
                    rows={classTitles[item.id].benefits}
                    disabled={savingClassId === item.id}
                    onChange={benefits => setClassTitles(current => ({ ...current, [item.id]: { ...current[item.id], benefits } }))}
                  />
                  <p className="admin-classes__fee-summary">
                    {item.feeAmount == null ? 'Fee not set' : `₹${item.feeAmount.toLocaleString('en-IN')}`}
                    {item.nonRefundable && ' · Non-refundable'}
                  </p>
                  <label className="admin-classes__meeting-link">
                    <span>Class fee (₹)</span>
                    <input type="number" min="1" max="500000" step="0.01" value={feeSettings[item.id]?.feeAmount ?? ''} onChange={(event) => setFeeSettings((current) => ({ ...current, [item.id]: { ...current[item.id], feeAmount: event.target.value } }))} />
                  </label>
                  <label className="admin-classes__meeting-link"><span>International fee (USD) · optional</span><input type="number" min="1" max="500000" step="0.01" value={feeSettings[item.id]?.feeUsd ?? ''} onChange={(event) => setFeeSettings((current) => ({ ...current, [item.id]: { ...current[item.id], feeUsd: event.target.value } }))} /></label>
                  <label className="admin-classes__refund-option">
                    <input type="checkbox" checked={feeSettings[item.id]?.nonRefundable ?? false} onChange={(event) => setFeeSettings((current) => ({ ...current, [item.id]: { ...current[item.id], nonRefundable: event.target.checked } }))} />
                    <span>Non-refundable fee</span>
                  </label>
                  <label className="admin-classes__meeting-link">
                    <span>Zoom / Google Meet link</span>
                    <input value={meetingLinks[item.id] ?? ''} placeholder="Not set" onChange={(event) => setMeetingLinks((current) => ({ ...current, [item.id]: event.target.value }))} />
                  </label>
                  <label className="admin-classes__meeting-link admin-classes__replacement-image">
                    <span>Replace class image <small>(optional)</small></span>
                    <input key={item.image} type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setReplacementImages((current) => ({ ...current, [item.id]: event.target.files?.[0] ?? null }))} />
                    <small>Leave empty to keep the current image.</small>
                  </label>
                  <div className="admin-classes__actions">
                    <button type="button" disabled={Boolean(savingClassId) || !classTitles[item.id]?.en?.trim() || !classTitles[item.id]?.ta?.trim() || !completeBenefits(classTitles[item.id].benefits) || !feeSettings[item.id]?.feeAmount} onClick={() => savePublishedClass(item)}>{savingClassId === item.id ? 'Saving…' : 'Save changes'}</button>
                    <button type="button" disabled={savingClassId === item.id} onClick={() => handleDelete(item)}>Delete class</button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        ) : <p className="admin-empty-state">No upcoming classes yet.</p>}
      </section>
    </div>
  )
}
