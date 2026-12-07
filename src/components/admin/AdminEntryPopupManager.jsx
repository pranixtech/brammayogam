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
      setMessage({ type: 'success', text: `${payload.popup.title} is now published as the entry popup.` })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally {
      setIsPublishing(false)
    }
  }

  const handleDelete = async () => {
    if (!window.confirm('Remove the entry popup from the public site?')) return
    setMessage({ type: '', text: '' })
    try {
      await deleteEntryPopup()
      setPopup(null)
      setSelectedClassId('')
      setMessage({ type: 'success', text: 'Entry popup removed.' })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    }
  }

  return (
    <div className="admin-entry-popup">
      <form className="admin-upload" onSubmit={handlePublish}>
        <div className="admin-upload__heading">
          <div><p className="section-kicker">Visitor announcement</p><h2>Entry Popup</h2></div>
          <p>Select one published Upcoming Class. Its current image and details will be used in the visitor popup.</p>
        </div>

        {isLoading ? <p className="admin-empty-state">Loading upcoming classes…</p> : classes.length ? (
          <div className="admin-entry-popup__choices" aria-label="Choose upcoming class for entry popup">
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
        ) : <p className="admin-empty-state">Add an Upcoming Class before publishing an entry popup.</p>}

        <button className="admin-button admin-button--primary" type="submit" disabled={!selectedClassId || isPublishing}>
          {isPublishing ? 'Publishing…' : popup ? 'Update entry popup' : 'Publish entry popup'}
        </button>
      </form>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role="status">{message.text}</p>}

      <section className="admin-photo-list" aria-live="polite">
        <div className="admin-photo-list__heading"><h2>Current popup</h2><span>{popup ? 'Active' : 'Not published'}</span></div>
        {popup ? (
          <article className="admin-entry-popup__current">
            <img src={popup.image} alt={popup.title} />
            <div>
              <div><strong>{popup.title}</strong><p>{popup.feeAmount == null ? 'Fee not configured' : formatFee(popup.feeAmount)}{popup.nonRefundable ? ' · Non-refundable' : ''}</p></div>
              <p>This Upcoming Class is shown to visitors once per browser session.</p>
              <button type="button" onClick={handleDelete}>Remove popup</button>
            </div>
          </article>
        ) : !isLoading && <p className="admin-empty-state">No entry popup is currently published.</p>}
      </section>
    </div>
  )
}
