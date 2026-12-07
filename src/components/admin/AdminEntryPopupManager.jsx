import { useEffect, useMemo, useRef, useState } from 'react'
import { deleteEntryPopup, getEntryPopup, uploadEntryPopup } from '../../services/entryPopupApi'

export function AdminEntryPopupManager() {
  const [popup, setPopup] = useState(null)
  const [file, setFile] = useState(null)
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const fileInput = useRef(null)
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])

  useEffect(() => {
    const controller = new AbortController()
    getEntryPopup(controller.signal)
      .then((payload) => setPopup(payload.popup))
      .catch((error) => {
        if (error.name !== 'AbortError') setMessage({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
  }, [previewUrl])

  const handleUpload = async (event) => {
    event.preventDefault()
    if (!file) return
    const formData = new FormData()
    formData.append('image', file)
    setIsUploading(true)
    setMessage({ type: '', text: '' })
    try {
      const payload = await uploadEntryPopup(formData)
      setPopup(payload.popup)
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      setMessage({ type: 'success', text: 'Entry popup image published successfully.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Remove the entry popup from the public site?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteEntryPopup()
      setPopup(null)
      setMessage({ type: 'success', text: 'Entry popup removed.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  return (
    <div className="admin-entry-popup">
      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Visitor announcement</p><h2>Entry Popup</h2></div>
          <p>Upload one promotional image. It appears once per browser session when a visitor enters the public site.</p>
        </div>
        <div className="admin-upload__fields">
          <label className="admin-file-picker">
            <span>{file ? file.name : popup ? 'Choose replacement image' : 'Choose popup image'}</span>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          <p className="admin-ads__guidance">JPG, PNG or WebP · up to 10 MB · landscape images work best</p>
          <button className="admin-button admin-button--primary" type="submit" disabled={!file || isUploading}>{isUploading ? 'Publishing…' : popup ? 'Replace popup' : 'Publish popup'}</button>
        </div>
        {previewUrl && <figure className="admin-class-preview"><img src={previewUrl} alt="Selected popup preview" /><figcaption><strong>New popup preview</strong><span>{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</span></figcaption></figure>}
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Current popup</h2><span>{popup ? 'Active' : 'Not published'}</span></div>
        {isLoading ? <p className="admin-empty-state">Loading popup…</p> : popup ? (
          <article className="admin-entry-popup__current">
            <img src={popup.image} alt="Current visitor entry popup" />
            <div><p>This image is currently shown to visitors once per browser session.</p><button type="button" onClick={handleDelete}>Remove popup</button></div>
          </article>
        ) : <p className="admin-empty-state">No entry popup is currently published.</p>}
      </section>
    </div>
  )
}
