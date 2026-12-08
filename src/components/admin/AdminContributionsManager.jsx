import { useEffect, useRef, useState } from 'react'
import { editableValue } from '../../i18n/localizedContent'
import {
  deleteContribution,
  getContributions,
  notifyContributionsUpdated,
  updateContribution,
  uploadContribution,
} from '../../services/contributionsApi'

const MAX_CONTRIBUTIONS = 5

export function AdminContributionsManager() {
  const [contributions, setContributions] = useState([])
  const [quote, setQuote] = useState({ en: '', ta: '' })
  const [file, setFile] = useState(null)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const [editingId, setEditingId] = useState(null)
  const [editQuote, setEditQuote] = useState({ en: '', ta: '' })
  const [editFile, setEditFile] = useState(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const fileInput = useRef(null)
  const editFileInput = useRef(null)
  const isAtLimit = contributions.length >= MAX_CONTRIBUTIONS

  useEffect(() => {
    const controller = new AbortController()
    getContributions(controller.signal)
      .then((payload) => setContributions(payload.contributions))
      .catch((error) => {
        if (error.name !== 'AbortError') setMessage({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  const handleUpload = async (event) => {
    event.preventDefault()
    if (!file || !quote.en.trim() || !quote.ta.trim() || isAtLimit) return
    if (file.size > 100 * 1024 * 1024) {
      setMessage({ type: 'error', text: 'Choose a file that is 100 MB or smaller.' })
      return
    }

    const formData = new FormData()
    formData.append('translations', JSON.stringify({ en: { quote: quote.en }, ta: { quote: quote.ta } }))
    formData.append('media', file)
    setIsUploading(true)
    setMessage({ type: '', text: '' })
    try {
      const { contribution } = await uploadContribution(formData)
      setContributions((current) => [...current, contribution])
      setQuote({ en: '', ta: '' })
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      notifyContributionsUpdated()
      setMessage({ type: 'success', text: 'Annathanam contribution published on the homepage.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleDelete = async (contribution) => {
    if (!window.confirm('Delete this Annathanam contribution and its media file permanently?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteContribution(contribution.id)
      setContributions((current) => current.filter((item) => item.id !== contribution.id))
      notifyContributionsUpdated()
      setMessage({ type: 'success', text: 'Annathanam contribution deleted.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  const startEditing = (contribution) => {
    setEditingId(contribution.id)
    setEditQuote({ en: editableValue(contribution, 'quote', 'en'), ta: editableValue(contribution, 'quote', 'ta') })
    setEditFile(null)
    setMessage({ type: '', text: '' })
    if (editFileInput.current) editFileInput.current.value = ''
  }

  const cancelEditing = () => {
    setEditingId(null)
    setEditQuote({ en: '', ta: '' })
    setEditFile(null)
    if (editFileInput.current) editFileInput.current.value = ''
  }

  const handleUpdate = async (event) => {
    event.preventDefault()
    if (!editingId || !editQuote.en.trim() || !editQuote.ta.trim()) return
    if (editFile && editFile.size > 100 * 1024 * 1024) {
      setMessage({ type: 'error', text: 'Choose a replacement file that is 100 MB or smaller.' })
      return
    }

    const formData = new FormData()
    formData.append('translations', JSON.stringify({ en: { quote: editQuote.en }, ta: { quote: editQuote.ta } }))
    if (editFile) formData.append('media', editFile)
    setIsUpdating(true)
    setMessage({ type: '', text: '' })
    try {
      const { contribution } = await updateContribution(editingId, formData)
      setContributions((current) => current.map((item) => item.id === contribution.id ? contribution : item))
      cancelEditing()
      notifyContributionsUpdated()
      setMessage({ type: 'success', text: 'Annathanam contribution updated.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUpdating(false)
    }
  }

  return (
    <div className="admin-contributions">
      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div>
            <p className="section-kicker">Contribution section</p>
            <h2>Annathanam</h2>
          </div>
          <p>Publish up to five images or videos for the homepage slider. Enter the quote displayed with each media item.</p>
        </div>

        {isAtLimit ? (
          <p className="admin-capacity-note">All five Annathanam slider slots are filled. Delete an existing item before uploading another.</p>
        ) : (
          <>
            <div className="admin-contributions__fields">
              <fieldset className="admin-i18n-panel"><legend>English</legend><label><span>Quote *</span><textarea value={quote.en} maxLength={1000} rows={5} required onChange={(event) => setQuote((value) => ({ ...value, en: event.target.value }))} /></label></fieldset>
              <fieldset className="admin-i18n-panel"><legend>தமிழ்</legend><label><span>மேற்கோள் *</span><textarea value={quote.ta} maxLength={1000} rows={5} required onChange={(event) => setQuote((value) => ({ ...value, ta: event.target.value }))} /></label></fieldset>
              <label className="admin-activities__field admin-activities__file">
                <span>Image or video file</span>
                <input
                  ref={fileInput}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                  required
                  onChange={(event) => setFile(event.target.files?.[0] ?? null)}
                />
                <small>JPG, PNG, WebP, MP4 or WebM · up to 100 MB · {MAX_CONTRIBUTIONS - contributions.length} slot{MAX_CONTRIBUTIONS - contributions.length === 1 ? '' : 's'} remaining</small>
              </label>
            </div>
            <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || !file || !quote.en.trim() || !quote.ta.trim()}>
              {isUploading ? 'Publishing…' : 'Publish contribution'}
            </button>
          </>
        )}
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading">
          <h2>Published Annathanam items</h2>
          <span>{contributions.length} / {MAX_CONTRIBUTIONS}</span>
        </div>
        {isLoading ? <p className="admin-empty-state">Loading Annathanam contributions…</p> : contributions.length ? (
          <div className="admin-contributions__grid">
            {contributions.map((contribution) => (
              <article className="admin-contributions__card" key={contribution.id}>
                <div className="admin-contributions__preview">
                  {contribution.mediaType === 'image'
                    ? <img src={contribution.src} alt="Annathanam contribution" loading="lazy" />
                    : <video src={contribution.src} controls preload="metadata" playsInline aria-label="Annathanam contribution" />}
                </div>
                {editingId === contribution.id ? (
                  <form className="admin-contributions__edit" onSubmit={handleUpdate}>
                    <fieldset className="admin-i18n-panel"><legend>English</legend><label><span>Quote *</span><textarea value={editQuote.en} maxLength={1000} rows={5} required onChange={(event) => setEditQuote((value) => ({ ...value, en: event.target.value }))} /></label></fieldset>
                    <fieldset className="admin-i18n-panel"><legend>தமிழ்</legend><label><span>மேற்கோள் *</span><textarea value={editQuote.ta} maxLength={1000} rows={5} required onChange={(event) => setEditQuote((value) => ({ ...value, ta: event.target.value }))} /></label></fieldset>
                    <label className="admin-activities__field admin-activities__file">
                      <span>Replace image or video (optional)</span>
                      <input
                        ref={editFileInput}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,video/mp4,video/webm"
                        onChange={(event) => setEditFile(event.target.files?.[0] ?? null)}
                      />
                      <small>Leave empty to keep the current media.</small>
                    </label>
                    <div className="admin-contributions__edit-actions">
                      <button className="admin-button admin-button--primary" type="submit" disabled={isUpdating || !editQuote.en.trim() || !editQuote.ta.trim()}>
                        {isUpdating ? 'Saving…' : 'Save changes'}
                      </button>
                      <button className="admin-button admin-button--quiet" type="button" disabled={isUpdating} onClick={cancelEditing}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <div className="admin-contributions__card-copy">
                    <blockquote>{contribution.quote}</blockquote>
                    <div className="admin-contributions__card-actions">
                      <button type="button" onClick={() => startEditing(contribution)}>Edit</button>
                      <button type="button" className="is-delete" onClick={() => handleDelete(contribution)}>Delete</button>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>
        ) : <p className="admin-empty-state">No Annathanam contribution has been published. The public section stays hidden until the first upload.</p>}
      </section>
    </div>
  )
}
