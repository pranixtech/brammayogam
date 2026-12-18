import { useEffect, useMemo, useState } from 'react'
import { editableValue } from '../../i18n/localizedContent'
import { getCountryName } from '../../data/countries'
import {
  createDeekshaProgram,
  deleteDeekshaProgram,
  getAdminDeekshaPrograms,
  getAdminDeekshaSubmissions,
  updateDeekshaProgram,
} from '../../services/deekshaApi'

const EMPTY_FORM = {
  titleEn: '', titleTa: '', subtitleEn: '', subtitleTa: '', descriptionEn: '', descriptionTa: '',
  benefitsTextEn: '', benefitsTextTa: '', meetingUrl: '', feeAmount: '', feeUsd: '', nonRefundable: false,
  sortOrder: '0', isPublished: true, image: '',
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function formatFee(value) {
  return value == null ? '—' : `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function AdminDeekshaManager() {
  const [programs, setPrograms] = useState([])
  const [submissions, setSubmissions] = useState([])
  const [form, setForm] = useState(EMPTY_FORM)
  const [imageFile, setImageFile] = useState(null)
  const [imageInputKey, setImageInputKey] = useState(0)
  const [editingId, setEditingId] = useState(null)
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [status, setStatus] = useState({ type: '', text: '' })
  const selectedImagePreview = useMemo(() => imageFile ? URL.createObjectURL(imageFile) : '', [imageFile])
  const imagePreview = selectedImagePreview || form.image

  useEffect(() => () => {
    if (selectedImagePreview) URL.revokeObjectURL(selectedImagePreview)
  }, [selectedImagePreview])

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      getAdminDeekshaPrograms(controller.signal),
      getAdminDeekshaSubmissions(search, controller.signal),
    ])
      .then(([programPayload, submissionPayload]) => {
        setPrograms(programPayload.programs)
        setSubmissions(submissionPayload.submissions)
        setStatus({ type: '', text: '' })
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setStatus({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [search])

  const updateField = (event) => {
    const { name, type, value, checked } = event.target
    setForm((current) => ({ ...current, [name]: type === 'checkbox' ? checked : value }))
  }

  const resetForm = () => {
    setForm(EMPTY_FORM)
    setImageFile(null)
    setImageInputKey((current) => current + 1)
    setEditingId(null)
  }

  const selectImage = (event) => {
    const file = event.target.files?.[0] ?? null
    if (file && !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      event.target.value = ''
      setImageFile(null)
      setStatus({ type: 'error', text: 'Choose a JPG, PNG or WebP image.' })
      return
    }
    if (file && file.size > 10 * 1024 * 1024) {
      event.target.value = ''
      setImageFile(null)
      setStatus({ type: 'error', text: 'Deeksha images must be 10 MB or smaller.' })
      return
    }
    setImageFile(file)
    setStatus({ type: '', text: '' })
  }

  const saveProgram = async (event) => {
    event.preventDefault()
    setIsSaving(true)
    setStatus({ type: '', text: '' })
    const payload = {
      translations: {
        en: { title: form.titleEn, subtitle: form.subtitleEn, description: form.descriptionEn, benefits: form.benefitsTextEn.split('\n').map((item) => item.trim()).filter(Boolean) },
        ta: { title: form.titleTa, subtitle: form.subtitleTa, description: form.descriptionTa, benefits: form.benefitsTextTa.split('\n').map((item) => item.trim()).filter(Boolean) },
      },
      meetingUrl: form.meetingUrl,
      feeAmount: form.feeAmount,
      feeUsd: form.feeUsd,
      nonRefundable: form.nonRefundable,
      sortOrder: Number(form.sortOrder),
      isPublished: form.isPublished,
      image: imageFile,
    }
    try {
      const result = editingId
        ? await updateDeekshaProgram(editingId, payload)
        : await createDeekshaProgram(payload)
      setPrograms((current) => {
        const next = editingId
          ? current.map((item) => item.id === editingId ? result.program : item)
          : [...current, result.program]
        return next.sort((first, second) => first.sortOrder - second.sortOrder || Number(first.id) - Number(second.id))
      })
      setStatus({ type: 'success', text: editingId ? 'Deeksha program updated.' : 'Deeksha program published.' })
      resetForm()
    } catch (error) {
      setStatus({ type: 'error', text: error.message })
    } finally {
      setIsSaving(false)
    }
  }

  const editProgram = (program) => {
    setEditingId(program.id)
    setForm({
      titleEn: editableValue(program, 'title', 'en'),
      titleTa: editableValue(program, 'title', 'ta'),
      subtitleEn: editableValue(program, 'subtitle', 'en'),
      subtitleTa: editableValue(program, 'subtitle', 'ta'),
      descriptionEn: editableValue(program, 'description', 'en'),
      descriptionTa: editableValue(program, 'description', 'ta'),
      meetingUrl: program.meetingUrl || '',
      benefitsTextEn: editableValue(program, 'benefits', 'en').join('\n'),
      benefitsTextTa: editableValue(program, 'benefits', 'ta').join('\n'),
      feeAmount: program.feeAmount == null ? '' : String(program.feeAmount),
      feeUsd: program.feeUsd == null ? '' : String(program.feeUsd),
      nonRefundable: program.nonRefundable,
      sortOrder: String(program.sortOrder),
      isPublished: program.isPublished,
      image: program.image || '',
    })
    setImageFile(null)
    setImageInputKey((current) => current + 1)
    setStatus({ type: '', text: '' })
    document.getElementById('admin-deeksha-editor')?.scrollIntoView({ block: 'start' })
  }

  const removeProgram = async (program) => {
    if (!window.confirm(`Delete “${program.title}” permanently?`)) return
    try {
      await deleteDeekshaProgram(program.id)
      setPrograms((current) => current.filter((item) => item.id !== program.id))
      if (editingId === program.id) resetForm()
      setStatus({ type: 'success', text: 'Deeksha program deleted.' })
    } catch (error) {
      setStatus({ type: 'error', text: error.message })
    }
  }

  return (
    <div className="admin-deeksha">
      <form id="admin-deeksha-editor" className="admin-upload admin-deeksha__editor" onSubmit={saveProgram}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Public Deeksha page</p><h2>{editingId ? 'Edit Deeksha Program' : 'Add Deeksha Program'}</h2></div>
          {editingId && <button className="admin-button admin-button--quiet" type="button" onClick={resetForm}>Cancel edit</button>}
        </div>
        <div className="admin-deeksha__fields">
          <fieldset className="admin-i18n-panel"><legend>English content</legend>
            <label><span>Program title *</span><input name="titleEn" value={form.titleEn} maxLength="160" required onChange={updateField} /></label>
            <label><span>Subtitle</span><input name="subtitleEn" value={form.subtitleEn} maxLength="240" onChange={updateField} /></label>
            <label><span>Description</span><textarea name="descriptionEn" value={form.descriptionEn} maxLength="2000" rows="4" onChange={updateField} /></label>
            <label><span>Benefits <small>one per line</small></span><textarea name="benefitsTextEn" value={form.benefitsTextEn} rows="8" onChange={updateField} /></label>
          </fieldset>
          <fieldset className="admin-i18n-panel"><legend>தமிழ் உள்ளடக்கம்</legend>
            <label><span>திட்டத்தின் தலைப்பு *</span><input name="titleTa" value={form.titleTa} maxLength="160" required onChange={updateField} /></label>
            <label><span>துணைத் தலைப்பு</span><input name="subtitleTa" value={form.subtitleTa} maxLength="240" onChange={updateField} /></label>
            <label><span>விளக்கம்</span><textarea name="descriptionTa" value={form.descriptionTa} maxLength="2000" rows="4" onChange={updateField} /></label>
            <label><span>பலன்கள் <small>ஒரு வரிக்கு ஒன்று</small></span><textarea name="benefitsTextTa" value={form.benefitsTextTa} rows="8" onChange={updateField} /></label>
          </fieldset>
          <label className="is-wide admin-deeksha__image-field">
            <span>Program image {!editingId && '*'} <small>{editingId ? 'choose a new image only to replace the current one' : 'JPG, PNG or WebP · maximum 10 MB'}</small></span>
            <input key={imageInputKey} type="file" accept="image/jpeg,image/png,image/webp" required={!editingId} onChange={selectImage} />
            {imagePreview && <img className="admin-deeksha__image-preview" src={imagePreview} alt="Deeksha program preview" />}
          </label>
          <label><span>Zoom / Google Meet link <small>optional, shown only in the signed-in user dashboard</small></span><input name="meetingUrl" type="url" value={form.meetingUrl} placeholder="https://meet.google.com/..." onChange={updateField} /></label>
          <label><span>Program fee (₹) *</span><input name="feeAmount" type="number" value={form.feeAmount} min="1" max="500000" step="0.01" required onChange={updateField} /></label>
          <label><span>International fee (USD) <small>optional; enables USD checkout</small></span><input name="feeUsd" type="number" value={form.feeUsd} min="1" max="500000" step="0.01" onChange={updateField} /></label>
          <label className="admin-deeksha__published"><input type="checkbox" name="nonRefundable" checked={form.nonRefundable} onChange={updateField} /><span>Fee is non-refundable</span></label>
          <label><span>Display order</span><input type="number" name="sortOrder" value={form.sortOrder} min="0" max="10000" required onChange={updateField} /></label>
          <label className="admin-deeksha__published"><input type="checkbox" name="isPublished" checked={form.isPublished} onChange={updateField} /><span>Published on user page</span></label>
        </div>
        <button className="admin-button admin-button--primary" type="submit" disabled={isSaving}>{isSaving ? 'Saving…' : editingId ? 'Save changes' : 'Add program'}</button>
      </form>

      {status.text && <p className={`admin-message admin-message--${status.type}`} role={status.type === 'error' ? 'alert' : 'status'}>{status.text}</p>}

      <section className="admin-deeksha__programs">
        <div className="admin-photo-list__heading"><h2>Deeksha Programs</h2><span>{programs.length} total</span></div>
        {isLoading ? <p className="admin-empty-state">Loading Deeksha programs…</p> : (
          <div className="admin-deeksha__program-grid">
            {programs.map((program) => (
              <article className="admin-deeksha__program" key={program.id}>
                <div className="admin-deeksha__program-details">
                  {program.image && <img src={program.image} alt="" />}
                  <div><span>{program.isPublished ? 'Published' : 'Hidden'} · Order {program.sortOrder}</span><h3>{program.title}</h3><p>{program.subtitle}</p><small>{formatFee(program.feeAmount)}{program.feeUsd != null ? ` · $${Number(program.feeUsd).toFixed(2)} USD` : ''}{program.nonRefundable ? ' · Non-refundable' : ''}</small>{program.meetingUrl && <small>Meeting link configured</small>}</div>
                </div>
                <div className="admin-deeksha__program-actions">
                  <button type="button" onClick={() => editProgram(program)}>Edit</button>
                  {!program.isBuiltIn && <button type="button" onClick={() => removeProgram(program)}>Delete</button>}
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="admin-deeksha__submissions">
        <div className="admin-photo-list__heading"><h2>Deeksha Submissions</h2><span>{submissions.length} records</span></div>
        <form className="admin-deeksha__search" onSubmit={(event) => { event.preventDefault(); setIsLoading(true); setSearch(searchInput.trim()) }}>
          <input type="search" value={searchInput} maxLength="120" placeholder="Search ID, name, phone, email or Deeksha" onChange={(event) => setSearchInput(event.target.value)} />
          <button type="submit">Search</button>
          {search && <button type="button" onClick={() => { setSearchInput(''); setSearch(''); setIsLoading(true) }}>Clear</button>}
        </form>
        {isLoading ? <p className="admin-empty-state">Loading submissions…</p> : submissions.length ? (
          <div className="admin-deeksha-table-wrap">
            <table className="admin-deeksha-table">
              <thead><tr><th>ID / Date</th><th>Name</th><th>Contact</th><th>Location</th><th>Selected Deeksha</th><th>Payment</th><th>Message</th></tr></thead>
              <tbody>{submissions.map((submission) => (
                <tr key={submission.id}>
                  <td data-label="ID / Date"><div><strong>#{submission.id}</strong><small>{formatDate(submission.createdAt)}</small></div></td>
                  <td data-label="Name"><div><strong>{submission.fullName}</strong>{submission.userId && <small>Account #{submission.userId}</small>}</div></td>
                  <td data-label="Contact"><div>{submission.email && <a href={`mailto:${submission.email}`}>{submission.email}</a>}<a href={`tel:${submission.phone.replace(/[^\d+]/g, '')}`}>{submission.phone}</a></div></td>
                  <td data-label="Location"><div>{submission.city || '—'}<small>{getCountryName(submission.country)}</small></div></td>
                  <td data-label="Selected Deeksha"><div><ul>{submission.selectedPrograms.map((program) => <li key={`${submission.id}-${program.id}`}>{program.title}</li>)}</ul></div></td>
                  <td data-label="Payment"><div><strong>{submission.currency === 'USD' ? `$${Number(submission.feeAmount).toFixed(2)} USD` : formatFee(submission.feeAmount)}</strong><small>{submission.paymentMethod || '—'} · {submission.paymentStatus || 'Legacy submission'}</small>{submission.razorpayPaymentId && <small>Payment: {submission.razorpayPaymentId}</small>}{submission.razorpayOrderId && <small>Order: {submission.razorpayOrderId}</small>}{submission.paymentVerifiedAt && <small>Verified {formatDate(submission.paymentVerifiedAt)} by {submission.paymentVerifiedBy}</small>}{submission.paymentMethod === 'RAZORPAY' && <small>WhatsApp: {submission.whatsappConfirmationStatus || 'Pending'}</small>}{submission.whatsappConfirmationError && <small>{submission.whatsappConfirmationError}</small>}{submission.nonRefundable && <small>Non-refundable</small>}</div></td>
                  <td data-label="Message"><div>{submission.message || '—'}</div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <p className="admin-empty-state">No Deeksha submissions found.</p>}
      </section>
    </div>
  )
}
