import { useEffect, useMemo, useRef, useState } from 'react'
import {
  deleteHeroImage,
  getHeroImages,
  notifyHeroImagesUpdated,
  uploadHeroImages,
} from '../../services/heroImagesApi'

const MAX_HERO_IMAGES = 3

export function AdminHeroImagesManager() {
  const [heroImages, setHeroImages] = useState([])
  const [selectedFiles, setSelectedFiles] = useState([])
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const fileInput = useRef(null)
  const previewItems = useMemo(
    () => selectedFiles.map((file) => ({ file, url: URL.createObjectURL(file) })),
    [selectedFiles],
  )

  useEffect(() => {
    const controller = new AbortController()
    getHeroImages(controller.signal)
      .then((payload) => setHeroImages(payload.heroImages))
      .catch((error) => {
        if (error.name !== 'AbortError') setMessage({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => () => {
    previewItems.forEach(({ url }) => URL.revokeObjectURL(url))
  }, [previewItems])

  const resetSelection = () => {
    setSelectedFiles([])
    if (fileInput.current) fileInput.current.value = ''
  }

  const handleFiles = (event) => {
    const files = Array.from(event.target.files ?? [])
    const availableSlots = MAX_HERO_IMAGES - heroImages.length
    if (files.length > availableSlots) {
      setMessage({
        type: 'error',
        text: availableSlots > 0
          ? `You can select only ${availableSlots} more hero image${availableSlots === 1 ? '' : 's'}.`
          : 'All 3 hero image slots are filled. Delete one before uploading another.',
      })
      setSelectedFiles(files.slice(0, availableSlots))
      return
    }
    setMessage({ type: '', text: '' })
    setSelectedFiles(files)
  }

  const handleUpload = async (event) => {
    event.preventDefault()
    if (!selectedFiles.length || heroImages.length + selectedFiles.length > MAX_HERO_IMAGES) return
    const formData = new FormData()
    selectedFiles.forEach((file) => formData.append('images', file))
    setIsUploading(true)
    setMessage({ type: '', text: '' })
    try {
      const payload = await uploadHeroImages(formData)
      setHeroImages((current) => [...current, ...payload.heroImages])
      resetSelection()
      notifyHeroImagesUpdated()
      setMessage({ type: 'success', text: `${payload.heroImages.length} hero image${payload.heroImages.length === 1 ? '' : 's'} uploaded successfully.` })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleDelete = async (heroImage) => {
    if (!window.confirm('Delete this hero image permanently?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteHeroImage(heroImage.id)
      setHeroImages((current) => current.filter((item) => item.id !== heroImage.id))
      notifyHeroImagesUpdated()
      setMessage({ type: 'success', text: 'Hero image deleted.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  const limitReached = heroImages.length >= MAX_HERO_IMAGES
  return (
    <div className="admin-hero-images">
      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Homepage header</p><h2>Hero Slider</h2></div>
          <p>Upload up to 3 images. One image stays static; two or three images automatically fade as a carousel.</p>
        </div>
        {limitReached && <p className="admin-capacity-note">All 3 hero image slots are filled. Delete one before uploading another.</p>}
        <div className="admin-upload__fields">
          <label className="admin-file-picker">
            <span>{selectedFiles.length ? `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose hero images'}</span>
            <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={limitReached} onChange={handleFiles} />
          </label>
          <p className="admin-ads__guidance">JPG, PNG or WebP · up to 10 MB each · wide landscape images work best</p>
          <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || limitReached || !selectedFiles.length}>{isUploading ? 'Uploading…' : 'Upload images'}</button>
        </div>
        {previewItems.length > 0 && (
          <div className="admin-ad-previews" aria-label="Selected hero image previews">
            {previewItems.map(({ file, url }) => (
              <figure className="admin-class-preview" key={`${file.name}-${file.lastModified}`}>
                <img src={url} alt="Selected hero preview" />
                <figcaption><strong>Preview</strong><span>{file.name} · {(file.size / (1024 * 1024)).toFixed(2)} MB</span></figcaption>
              </figure>
            ))}
          </div>
        )}
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Published hero images</h2><span>{heroImages.length} / {MAX_HERO_IMAGES}</span></div>
        {isLoading ? <p className="admin-empty-state">Loading hero images…</p> : heroImages.length ? (
          <div className="admin-classes__grid">
            {heroImages.map((heroImage, index) => (
              <article className="admin-classes__card" key={heroImage.id}>
                <img src={heroImage.image} alt={`Hero slide ${index + 1}`} loading="lazy" />
                <div><strong>Slide {index + 1}</strong><button type="button" onClick={() => handleDelete(heroImage)}>Delete</button></div>
              </article>
            ))}
          </div>
        ) : <p className="admin-empty-state">The original homepage hero image is currently displayed.</p>}
      </section>
    </div>
  )
}
