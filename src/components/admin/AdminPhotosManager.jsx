import { useEffect, useRef, useState } from 'react'
import { Navigate, NavLink, useParams } from 'react-router-dom'
import { AdminTranslationsEditor } from './AdminTranslationsEditor'
import {
  deleteGalleryPhoto,
  getGalleryPhotos,
  notifyGalleryUpdated,
  uploadGalleryPhotos,
} from '../../services/galleryApi'

const CATEGORIES = [
  { id: 'guru', label: 'Guru' },
  { id: 'online-classes', label: 'Online Classes' },
  { id: 'annathanam', label: 'Annathanam' },
  { id: 'others', label: 'Others' },
]

export function AdminPhotosManager() {
  const { category } = useParams()
  if (!CATEGORIES.some(item => item.id === category)) {
    return <Navigate to="/admin/photos/guru" replace />
  }
  return <PhotoCategory key={category} activeCategory={category} />
}

function PhotoCategory({ activeCategory }) {
  const [photos, setPhotos] = useState([])
  const [selectedFiles, setSelectedFiles] = useState([])
  const [altText, setAltText] = useState({ en: '', ta: '' })
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isUploading, setIsUploading] = useState(false)
  const fileInputRef = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    getGalleryPhotos(activeCategory, controller.signal)
      .then((payload) => setPhotos(payload.photos))
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setMessage({ type: 'error', text: requestError.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [activeCategory])

  const handleUpload = async (event) => {
    event.preventDefault()
    if (selectedFiles.length === 0) return

    setIsUploading(true)
    setMessage({ type: '', text: '' })
    const formData = new FormData()
    formData.append('categoryId', activeCategory)
    formData.append('translations', JSON.stringify({ en: { alt: altText.en }, ta: { alt: altText.ta } }))
    selectedFiles.forEach((file) => formData.append('images', file))

    try {
      const payload = await uploadGalleryPhotos(formData)
      setPhotos((current) => [...payload.photos, ...current])
      notifyGalleryUpdated(activeCategory)
      setSelectedFiles([])
      setAltText({ en: '', ta: '' })
      if (fileInputRef.current) fileInputRef.current.value = ''
      setMessage({ type: 'success', text: `${payload.photos.length} photo${payload.photos.length === 1 ? '' : 's'} uploaded successfully.` })
    } catch (requestError) {
      setMessage({ type: 'error', text: requestError.message })
    } finally {
      setIsUploading(false)
    }
  }

  const handleDelete = async (photo) => {
    if (!window.confirm('Delete this photo permanently?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteGalleryPhoto(photo.id)
      setPhotos((current) => current.filter(({ id }) => id !== photo.id))
      notifyGalleryUpdated(activeCategory)
      setMessage({ type: 'success', text: 'Photo deleted.' })
    } catch (requestError) {
      setMessage({ type: 'error', text: requestError.message })
    }
  }

  return (
    <>
      <nav className="admin-category-tabs" aria-label="Photo categories">
        {CATEGORIES.map((category) => (
          <NavLink
            key={category.id}
            to={`/admin/photos/${category.id}`}
            className={({ isActive }) => isActive ? 'is-active' : ''}
          >
            {category.label}
          </NavLink>
        ))}
      </nav>

      <form className="admin-upload" onSubmit={handleUpload}>
        <div className="admin-upload__heading">
          <div>
            <p className="section-kicker">Add new photos</p>
            <h2>{CATEGORIES.find(({ id }) => id === activeCategory)?.label}</h2>
          </div>
          <p>JPG, PNG or WebP. Up to 20 images at once, 10 MB each.</p>
        </div>
        <div className="admin-upload__fields">
          <label className="admin-file-picker">
            <span>{selectedFiles.length > 0 ? `${selectedFiles.length} image${selectedFiles.length === 1 ? '' : 's'} selected` : 'Choose images'}</span>
            <input
              ref={fileInputRef}
              type="file"
              name="images"
              accept="image/jpeg,image/png,image/webp"
              multiple
              required
              onChange={(event) => setSelectedFiles(Array.from(event.target.files ?? []))}
            />
          </label>
          <label className="admin-alt-field"><span>Image description (English)</span><input value={altText.en} maxLength="240" onChange={(event) => setAltText((value) => ({ ...value, en: event.target.value }))} /></label>
          <label className="admin-alt-field"><span>பட விளக்கம் (தமிழ்)</span><input value={altText.ta} maxLength="240" onChange={(event) => setAltText((value) => ({ ...value, ta: event.target.value }))} /></label>
          <button className="admin-button admin-button--primary" type="submit" disabled={isUploading || selectedFiles.length === 0}>
            {isUploading ? 'Uploading…' : 'Upload photos'}
          </button>
        </div>
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading">
          <h2>Uploaded photos</h2>
          <span>{photos.length} total</span>
        </div>
        {isLoading ? (
          <p className="admin-empty-state">Loading photos…</p>
        ) : photos.length > 0 ? (
          <div className="admin-photo-grid">
            {photos.map((photo) => (
              <article className="admin-photo-card" key={photo.id}>
                <img src={photo.src} alt={photo.alt} loading="lazy" />
                <div className="admin-photo-card__details">
                  <p>{photo.alt}</p>
                  <button type="button" onClick={() => handleDelete(photo)}>Delete</button>
                  <AdminTranslationsEditor item={photo} resource="photos" fields={[{ key: 'alt', label: 'Image description', maxLength: 240 }]} onSaved={(updated) => { setPhotos((current) => current.map((entry) => entry.id === updated.id ? updated : entry)); notifyGalleryUpdated(activeCategory) }} />
                </div>
              </article>
            ))}
          </div>
        ) : (
          <p className="admin-empty-state">No admin-uploaded photos in this category yet.</p>
        )}
      </section>
    </>
  )
}
