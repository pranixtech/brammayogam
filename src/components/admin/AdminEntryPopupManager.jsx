import { useEffect, useState } from 'react'
import { getAdminUpcomingClasses } from '../../services/classesApi'
import { deleteEntryPopup, getEntryPopup, publishEntryPopup } from '../../services/entryPopupApi'

const formatFee = (amount) => `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`

export function AdminEntryPopupManager() {
  const [popup, setPopup] = useState(null)
  const [classes, setClasses] = useState([])
  const [selectedClassId, setSelectedClassId] = useState('')
  const [message, setMessage] = useState({ type: '', text: '' })
  const [isLoading, setIsLoading] = useState(true)
  const [isPublishing, setIsPublishing] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      getEntryPopup(controller.signal),
      getAdminUpcomingClasses(controller.signal),
    ])
      .then(([popupPayload, classesPayload]) => {
        setPopup(popupPayload.popup)
        setClasses(classesPayload.classes)
        setSelectedClassId(popupPayload.popup?.classId || '')
      })
      .catch((error) => {
        if (error.name !== 'AbortError') setMessage({ type: 'error', text: error.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  const handlePublish = async (event) => {
    event.preventDefault()
    if (!selectedClassId) return
    setIsPublishing(true)
    setMessage({ type: '', text: '' })
    try {
      const payload = await publishEntryPopup(selectedClassId)
      setPopup(payload.popup)
      setMessage({ type: 'success', text: `${payload.popup.title} is now featured in the popup and banner.` })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsPublishing(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Remove the first-visit popup and link the banner to all upcoming classes?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteEntryPopup()
      setPopup(null)
      setSelectedClassId('')
      setMessage({ type: 'success', text: 'Popup removed. The banner now links to all upcoming classes.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  return (
    <div className="admin-entry-popup">
      <form className="admin-upload" onSubmit={handlePublish}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Visitor announcement</p><h2>Class Banner &amp; Popup</h2></div>
          <p>Choose a class for both the first-visit popup and the banner. The popup appears once per tab session. Closing it leaves the banner visible.</p>
        </div>

        {isLoading ? <p className="admin-empty-state">Loading upcoming classes…</p> : classes.length ? (
          <div className="admin-entry-popup__choices" aria-label="Choose a class to feature">
            {classes.map((item) => {
              const isSelected = selectedClassId === item.id
              return (
                <button
                  className={`admin-entry-popup__choice${isSelected ? ' is-selected' : ''}`}
                  type="button"
                  aria-pressed={isSelected}
                  onClick={() => setSelectedClassId(item.id)}
                  key={item.id}
                >
                  <img src={item.image} alt="" loading="lazy" />
                  <span>
                    <strong>{item.title}</strong>
                    <small>{item.feeAmount == null ? 'Fee not configured' : formatFee(item.feeAmount)}{item.nonRefundable ? ' · Non-refundable' : ''}</small>
                  </span>
                </button>
              )
            })}
          </div>
        ) : <p className="admin-empty-state">Add an upcoming class to feature it here.</p>}

        <button className="admin-button admin-button--primary" type="submit" disabled={!selectedClassId || isPublishing}>
          {isPublishing ? 'Publishing…' : popup ? 'Update featured class' : 'Feature this class'}
        </button>
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Featured class</h2><span>{popup ? 'Active' : 'All classes'}</span></div>
        {popup ? (
          <article className="admin-entry-popup__current">
            <img src={popup.image} alt={popup.title} />
            <div>
              <div><strong>{popup.title}</strong><p>{popup.feeAmount == null ? 'Fee not configured' : formatFee(popup.feeAmount)}{popup.nonRefundable ? ' · Non-refundable' : ''}</p></div>
              <p>The popup and banner link directly to this class.</p>
              <button type="button" onClick={handleDelete}>Remove featured class</button>
            </div>
          </article>
        ) : !isLoading && <p className="admin-empty-state">The banner links to all upcoming classes.</p>}
      </section>
    </div>
  )
}
