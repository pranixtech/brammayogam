import { useEffect, useMemo, useRef, useState } from 'react'
import {
  getSpiritualImage,
  notifySpiritualImageUpdated,
  restoreDefaultSpiritualImage,
  updateSpiritualImageDescription,
  uploadSpiritualImage,
} from '../../services/spiritualImageApi'

export function AdminSpiritualImageManager() {
  const [spiritualImage, setSpiritualImage] = useState(null)
  const [file, setFile] = useState(null)
  const [description, setDescription] = useState({ en: '', ta: '' })
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const fileInput = useRef(null)
  const previewUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file])

  useEffect(() => {
    const controller = new AbortController()
    getSpiritualImage(controller.signal)
      .then((payload) => {
        setSpiritualImage(payload.spiritualImage)
        setDescription({ en: payload.spiritualImage.translations?.en?.description || payload.spiritualImage.description, ta: payload.spiritualImage.translations?.ta?.description || payload.spiritualImage.description })
      })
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
      const payload = await uploadSpiritualImage(formData)
      setSpiritualImage(payload.spiritualImage)
      setFile(null)
      if (fileInput.current) fileInput.current.value = ''
      notifySpiritualImageUpdated()
      setMessage({ type: 'success', text: 'Homepage spiritual image updated successfully.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleRestore = async () => {
    if (!window.confirm('Restore the original Aadhi Nathar image?')) return
    setMessage({ type: '', text: '' })
    try {
      const payload = await restoreDefaultSpiritualImage()
      setSpiritualImage(payload.spiritualImage)
      notifySpiritualImageUpdated()
      setMessage({ type: 'success', text: 'Original Aadhi Nathar image restored.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  const handleDescriptionSave = async (event) => {
    event.preventDefault()
    setIsUploading(true)
    setMessage({ type: '', text: '' })
    try {
      const payload = await updateSpiritualImageDescription({ en: { description: description.en }, ta: { description: description.ta } })
      setSpiritualImage(payload.spiritualImage)
      setDescription({ en: payload.spiritualImage.translations?.en?.description || payload.spiritualImage.description, ta: payload.spiritualImage.translations?.ta?.description || payload.spiritualImage.description })
      notifySpiritualImageUpdated()
      setMessage({ type: 'success', text: 'Aadhi Nathar description updated successfully.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  return (
    <div className="admin-spiritual-image">
      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Homepage feature</p><h2>Aadhi Nathar Image</h2></div>
          <p>Replace the image shown immediately after Guru’s Interviews on the homepage.</p>
        </div>
        <div className="admin-upload__fields">
          <label className="admin-file-picker">
            <span>{file ? file.name : 'Choose replacement image'}</span>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" required onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
          </label>
          <p className="admin-ads__guidance">JPG, PNG or WebP · up to 10 MB · portrait images work best</p>
          <button className="admin-button admin-button--primary" type="submit" disabled={!file || isUploading}>{isUploading ? 'Updating…' : 'Update image'}</button>
        </div>
        {previewUrl && <figure className="admin-class-preview"><img src={previewUrl} alt="New Aadhi Nathar preview" /><figcaption><strong>New image preview</strong><span>{file.name}</span></figcaption></figure>}
      </form>

      <form className="admin-upload admin-spiritual-description" onSubmit={handleDescriptionSave}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Homepage content</p><h2>Aadhi Nathar Description</h2></div>
          <p>Store the English and Tamil descriptions separately. The public language selector chooses the matching version.</p>
        </div>
        <div className="admin-i18n-grid">
          <label><span>English description</span><textarea value={description.en} minLength={20} maxLength={5000} rows={9} required onChange={(event) => setDescription((value) => ({ ...value, en: event.target.value }))} /></label>
          <label><span>தமிழ் விளக்கம்</span><textarea value={description.ta} minLength={20} maxLength={5000} rows={9} required onChange={(event) => setDescription((value) => ({ ...value, ta: event.target.value }))} /></label>
        </div>
        <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || description.en.trim().length < 20 || description.ta.trim().length < 20}>{isUploading ? 'Saving…' : 'Save descriptions'}</button>
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Current image</h2><span>{spiritualImage?.isDefault ? 'Original' : 'Admin updated'}</span></div>
        {isLoading ? <p className="admin-empty-state">Loading image…</p> : spiritualImage ? (
          <article className="admin-spiritual-image__current">
            <img src={spiritualImage.image} alt="Current Aadhi Nathar" />
            <div>
              <p>This image appears immediately after Guru’s Interviews.</p>
              {!spiritualImage.isDefault && <button type="button" onClick={handleRestore}>Restore original</button>}
            </div>
          </article>
        ) : <p className="admin-empty-state">The image could not be loaded.</p>}
      </section>
    </div>
  )
}
