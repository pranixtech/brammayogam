import { lazy, Suspense, useEffect, useState } from 'react'
import 'react-quill-new/dist/quill.snow.css'
import { getCountryName } from '../../data/countries'
import {
  approveRegistration,
  deleteAdminRegistration,
  getAdminRegistrations,
  getRegistrationShareTemplate,
  undoRegistrationPaymentVerification,
  updateRegistrationShareTemplate,
  verifyRegistrationPayment,
} from '../../services/submissionsApi'

const PANEL = {
  title: 'Online class registrations',
  description: 'Search registrations, approve new entries, and review earlier payment proofs.',
  empty: 'No online class registrations match these filters.',
}

const ReactQuill = lazy(() => import('react-quill-new'))

const TEMPLATE_MODULES = {
  toolbar: [
    ['bold', 'italic', 'underline'],
    [{ list: 'ordered' }, { list: 'bullet' }],
    ['clean'],
  ],
}

const TEMPLATE_FORMATS = ['bold', 'italic', 'underline', 'list']

function htmlToWhatsAppText(html) {
  const preparedHtml = String(html ?? '')
    .replace(/<(strong|b)>/gi, '*')
    .replace(/<\/(strong|b)>/gi, '*')
    .replace(/<(em|i)>/gi, '_')
    .replace(/<\/(em|i)>/gi, '_')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/li>/gi, '\n')
  const documentFragment = new DOMParser().parseFromString(preparedHtml, 'text/html')
  return (documentFragment.body.textContent || '').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim()
}

function whatsAppPhone(value) {
  let digits = String(value ?? '').replace(/\D/g, '')
  if (digits.startsWith('0')) digits = digits.slice(1)
  if (digits.length === 10) digits = `91${digits}`
  return digits
}

function registrationMessage(templateHtml, item) {
  const replacements = {
    name: item.fullName || '',
    class: item.classTitle || 'Online class',
    registrationId: `#${item.id}`,
    city: item.city || '',
    country: getCountryName(item.country) || '',
    paymentMethod: item.paymentMethod || '',
    phone: item.phone || '',
    email: item.email || '',
  }
  return Object.entries(replacements).reduce(
    (message, [key, value]) => message.replaceAll(`{${key}}`, value),
    htmlToWhatsAppText(templateHtml),
  )
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

export function AdminSubmissionsPanel({ kind, focusRegistrationId = '' }) {
  const [items, setItems] = useState([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [pageSize, setPageSize] = useState(20)
  const [refreshKey, setRefreshKey] = useState(0)
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const initialSearch = focusRegistrationId ? `#${focusRegistrationId}` : ''
  const [searchInput, setSearchInput] = useState(initialSearch)
  const [search, setSearch] = useState(initialSearch)
  const [paymentStatus, setPaymentStatus] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sortBy, setSortBy] = useState('createdAt')
  const [sortDirection, setSortDirection] = useState('desc')
  const [verifyingId, setVerifyingId] = useState(null)
  const [undoItem, setUndoItem] = useState(null)
  const [undoPassword, setUndoPassword] = useState('')
  const [isUndoing, setIsUndoing] = useState(false)
  const [undoError, setUndoError] = useState('')
  const [deleteItem, setDeleteItem] = useState(null)
  const [deletePassword, setDeletePassword] = useState('')
  const [isDeleting, setIsDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [notificationTargetId, setNotificationTargetId] = useState(focusRegistrationId)
  const [shareTemplate, setShareTemplate] = useState('')
  const [isTemplateLoading, setIsTemplateLoading] = useState(true)
  const [isTemplateSaving, setIsTemplateSaving] = useState(false)
  const [templateMessage, setTemplateMessage] = useState({ type: '', text: '' })

  useEffect(() => {
    const controller = new AbortController()
    getRegistrationShareTemplate(controller.signal)
      .then(({ template }) => {
        setShareTemplate(template.templateHtml)
        setTemplateMessage({ type: '', text: '' })
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') setTemplateMessage({ type: 'error', text: requestError.message })
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsTemplateLoading(false)
      })
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    getAdminRegistrations({ page, search, paymentStatus, dateFrom, dateTo, sortBy, sortDirection }, controller.signal)
      .then((payload) => {
        setItems(payload.registrations)
        setTotal(payload.total)
        setPageSize(payload.pageSize)
        setError('')
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') {
          setItems([])
          setTotal(0)
          setError(requestError.message)
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [dateFrom, dateTo, page, paymentStatus, refreshKey, search, sortBy, sortDirection])

  useEffect(() => {
    if (!notificationTargetId || !items.some((item) => String(item.id) === notificationTargetId)) return
    window.requestAnimationFrame(() => document.getElementById(`admin-registration-${notificationTargetId}`)?.scrollIntoView({ block: 'center' }))
  }, [items, notificationTargetId])

  useEffect(() => {
    if (!undoItem) return undefined
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !isUndoing) {
        setUndoItem(null)
        setUndoPassword('')
        setUndoError('')
      }
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [isUndoing, undoItem])

  useEffect(() => {
    if (!deleteItem) return undefined
    const previousOverflow = document.body.style.overflow
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !isDeleting) {
        setDeleteItem(null)
        setDeletePassword('')
        setDeleteError('')
      }
    }
    document.body.style.overflow = 'hidden'
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.body.style.overflow = previousOverflow
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [deleteItem, isDeleting])

  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const refresh = () => {
    setIsLoading(true)
    setRefreshKey((current) => current + 1)
  }
  const changePage = (nextPage) => {
    setIsLoading(true)
    setPage(nextPage)
  }
  const applySearch = (event) => {
    event.preventDefault()
    setPage(1)
    setIsLoading(true)
    setSearch(searchInput.trim())
  }
  const clearFilters = () => {
    setSearchInput('')
    setSearch('')
    setPaymentStatus('')
    setDateFrom('')
    setDateTo('')
    setSortBy('createdAt')
    setSortDirection('desc')
    setNotificationTargetId('')
    setPage(1)
    setIsLoading(true)
  }
  const changeSort = (column) => {
    setSortDirection((current) => (sortBy === column && current === 'asc' ? 'desc' : 'asc'))
    setSortBy(column)
    setPage(1)
    setIsLoading(true)
  }
  const verifyPayment = async (item) => {
    if (!window.confirm(`Verify the payment submitted by ${item.fullName}? Check the bank transaction before continuing.`)) return
    setVerifyingId(item.id)
    setError('')
    setMessage('')
    try {
      const { registration } = await verifyRegistrationPayment(item.id)
      setItems((current) => current.map((entry) => (
        entry.id === item.id ? { ...entry, ...registration } : entry
      )))
      setMessage(`${item.fullName}'s payment has been marked as verified.`)
      if (paymentStatus === 'PENDING') {
        setIsLoading(true)
        setRefreshKey((current) => current + 1)
      }
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setVerifyingId(null)
    }
  }
  const approve = async (item) => {
    if (!window.confirm(`Approve ${item.fullName}'s class registration and release the meeting link when available?`)) return
    setVerifyingId(item.id)
    setError('')
    setMessage('')
    try {
      const { registration } = await approveRegistration(item.id)
      setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, ...registration } : entry))
      setMessage(`${item.fullName}'s registration has been approved.`)
      if (paymentStatus === 'REGISTERED') refresh()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setVerifyingId(null)
    }
  }
  const openUndo = (item) => {
    setUndoItem(item)
    setUndoPassword('')
    setUndoError('')
  }
  const closeUndo = () => {
    if (isUndoing) return
    setUndoItem(null)
    setUndoPassword('')
    setUndoError('')
  }
  const undoVerification = async (event) => {
    event.preventDefault()
    if (!undoItem || !undoPassword) return
    setIsUndoing(true)
    setUndoError('')
    setError('')
    setMessage('')
    try {
      const { registration } = await undoRegistrationPaymentVerification(undoItem.id, undoPassword)
      setItems((current) => current.map((entry) => (
        entry.id === undoItem.id ? { ...entry, ...registration } : entry
      )))
      setMessage(undoItem.paymentStatus === 'APPROVED'
        ? `${undoItem.fullName}'s registration has been returned to Received.`
        : `${undoItem.fullName}'s payment verification has been returned to Pending.`)
      setUndoItem(null)
      setUndoPassword('')
      if (paymentStatus === 'VERIFIED' || paymentStatus === 'APPROVED') {
        setIsLoading(true)
        setRefreshKey((current) => current + 1)
      }
    } catch (requestError) {
      setUndoError(requestError.message)
    } finally {
      setIsUndoing(false)
    }
  }
  const openDelete = (item) => {
    setDeleteItem(item)
    setDeletePassword('')
    setDeleteError('')
  }
  const closeDelete = () => {
    if (isDeleting) return
    setDeleteItem(null)
    setDeletePassword('')
    setDeleteError('')
  }
  const deleteRegistration = async (event) => {
    event.preventDefault()
    if (!deleteItem || !deletePassword) return
    setIsDeleting(true)
    setDeleteError('')
    setError('')
    setMessage('')
    try {
      const deletedName = deleteItem.fullName
      await deleteAdminRegistration(deleteItem.id, deletePassword)
      setItems((current) => current.filter((entry) => entry.id !== deleteItem.id))
      setTotal((current) => Math.max(0, current - 1))
      setDeleteItem(null)
      setDeletePassword('')
      setMessage(`${deletedName}'s registration has been deleted.`)
      if (items.length === 1 && page > 1) setPage((current) => current - 1)
      else setRefreshKey((current) => current + 1)
    } catch (requestError) {
      setDeleteError(requestError.message)
    } finally {
      setIsDeleting(false)
    }
  }
  const sortIndicator = (column) => (sortBy === column ? (sortDirection === 'asc' ? '↑' : '↓') : '↕')
  const saveShareTemplate = async () => {
    if (!htmlToWhatsAppText(shareTemplate)) {
      setTemplateMessage({ type: 'error', text: 'Enter a WhatsApp message template.' })
      return
    }
    setIsTemplateSaving(true)
    setTemplateMessage({ type: '', text: '' })
    try {
      const { template } = await updateRegistrationShareTemplate(shareTemplate)
      setShareTemplate(template.templateHtml)
      setTemplateMessage({ type: 'success', text: 'WhatsApp message template saved.' })
    } catch (requestError) {
      setTemplateMessage({ type: 'error', text: requestError.message })
    } finally {
      setIsTemplateSaving(false)
    }
  }
  const shareOnWhatsApp = (item) => {
    const phone = whatsAppPhone(item.phone)
    const messageText = registrationMessage(shareTemplate, item)
    if (!phone || !messageText) {
      setTemplateMessage({ type: 'error', text: 'A valid WhatsApp number and message template are required.' })
      return
    }
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(messageText)}`, '_blank', 'noopener,noreferrer')
  }

  return (
    <section className="admin-submissions" aria-labelledby={`admin-${kind}-title`}>
      <div className="admin-submissions__heading">
        <div>
          <p className="section-kicker">Inbox</p>
          <h2 id={`admin-${kind}-title`}>{PANEL.title}</h2>
          <p>{PANEL.description}</p>
        </div>
        <button className="admin-button admin-button--quiet" type="button" onClick={refresh} disabled={isLoading}>Refresh</button>
      </div>

      <section className="admin-whatsapp-template" aria-labelledby="registration-whatsapp-template-title">
        <div className="admin-whatsapp-template__heading">
          <div>
            <p className="section-kicker">Registration message</p>
            <h3 id="registration-whatsapp-template-title">WhatsApp Template</h3>
          </div>
          <button className="admin-button admin-button--primary" type="button" disabled={isTemplateLoading || isTemplateSaving} onClick={saveShareTemplate}>
            {isTemplateSaving ? 'Saving…' : 'Save template'}
          </button>
        </div>
        <p className="admin-whatsapp-template__help">
          Available placeholders: <code>{'{name}'}</code>, <code>{'{class}'}</code>, <code>{'{registrationId}'}</code>, <code>{'{city}'}</code>, <code>{'{country}'}</code>, <code>{'{paymentMethod}'}</code>, <code>{'{phone}'}</code>, <code>{'{email}'}</code>
        </p>
        <Suspense fallback={<div className="admin-whatsapp-template__loading" role="status">Loading editor…</div>}>
          <ReactQuill
            theme="snow"
            value={shareTemplate}
            modules={TEMPLATE_MODULES}
            formats={TEMPLATE_FORMATS}
            readOnly={isTemplateLoading}
            placeholder={isTemplateLoading ? 'Loading template…' : 'Create the WhatsApp message sent after approval.'}
            onChange={setShareTemplate}
          />
        </Suspense>
        {templateMessage.text && <p className={`admin-message admin-message--${templateMessage.type}`} role={templateMessage.type === 'error' ? 'alert' : 'status'}>{templateMessage.text}</p>}
      </section>

      <div className="admin-registration-filters">
        <form className="admin-registration-filters__search" role="search" onSubmit={applySearch}>
          <label htmlFor="registration-search">Search registrations</label>
          <div>
            <input id="registration-search" type="search" value={searchInput} maxLength="120" placeholder="Name, email, phone, class or status" onChange={(event) => setSearchInput(event.target.value)} />
            <button type="submit">Search</button>
          </div>
        </form>
        <label className="admin-registration-filters__status">
          <span>Registration status</span>
          <select
            value={paymentStatus}
            onChange={(event) => {
              setPaymentStatus(event.target.value)
              setPage(1)
              setIsLoading(true)
            }}
          >
            <option value="">All statuses</option>
            <option value="REGISTERED">Received</option>
            <option value="APPROVED">Approved</option>
            <option value="PENDING">Payment pending (earlier registrations)</option>
            <option value="VERIFIED">Payment verified (earlier registrations)</option>
          </select>
        </label>
        <label>
          <span>From date</span>
          <input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setPage(1); setIsLoading(true) }} />
        </label>
        <label>
          <span>To date</span>
          <input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); setPage(1); setIsLoading(true) }} />
        </label>
        {(search || paymentStatus || dateFrom || dateTo || sortBy !== 'createdAt' || sortDirection !== 'desc') && <button className="admin-registration-filters__clear" type="button" onClick={clearFilters}>Clear filters</button>}
      </div>

      {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}
      {message && <p className="admin-message admin-message--success" role="status">{message}</p>}
      <p className="admin-submissions__count">{total} submission{total === 1 ? '' : 's'}</p>

      {isLoading ? (
        <p className="admin-empty-state" role="status">Loading submissions…</p>
      ) : items.length > 0 ? (
        <div className="admin-registration-table-wrap">
          <table className="admin-registration-table">
            <thead>
              <tr>
                <th>ID</th>
                <th><button type="button" onClick={() => changeSort('fullName')}>Registrant <span>{sortIndicator('fullName')}</span></button></th>
                <th>Contact</th>
                <th><button type="button" onClick={() => changeSort('classTitle')}>Class <span>{sortIndicator('classTitle')}</span></button></th>
                <th>Location</th>
                <th>Fee / payment</th>
                <th>Proof</th>
                <th><button type="button" onClick={() => changeSort('paymentStatus')}>Status <span>{sortIndicator('paymentStatus')}</span></button></th>
                <th><button type="button" onClick={() => changeSort('createdAt')}>Submitted <span>{sortIndicator('createdAt')}</span></button></th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr className={String(item.id) === notificationTargetId ? 'is-notification-target' : undefined} id={`admin-registration-${item.id}`} key={item.id}>
                  <td>#{item.id}</td>
                  <td><strong>{item.fullName}</strong>{item.userId && <small>Account #{item.userId}</small>}{item.message && <small title={item.message}>{item.message}</small>}</td>
                  <td><a href={`mailto:${item.email}`}>{item.email}</a><a href={`tel:${item.phone.replace(/[^\d+]/g, '')}`}>{item.phone}</a></td>
                  <td>{item.classTitle || 'General enquiry'}</td>
                  <td>{item.city || '—'}<small>{getCountryName(item.country)}</small></td>
                  <td>
                    {item.paymentMethod || 'No payment collected'}
                    {item.feeAmount != null && <small>Fee: ₹{Number(item.feeAmount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}</small>}
                    {item.nonRefundable && <small>Non-refundable</small>}
                    {item.razorpayPaymentId && <small>Payment: {item.razorpayPaymentId}</small>}
                    {item.razorpayOrderId && <small>Order: {item.razorpayOrderId}</small>}
                  </td>
                  <td>{item.hasPaymentScreenshot ? <a href={`/api/admin/registrations/${encodeURIComponent(item.id)}/payment-screenshot`} target="_blank" rel="noreferrer">View proof</a> : '—'}</td>
                  <td>
                    <span className={`admin-payment-status admin-payment-status--${(item.paymentStatus || 'none').toLowerCase()}`}>
                      {item.paymentStatus === 'REGISTERED' ? 'Received' : item.paymentStatus === 'APPROVED' ? 'Approved' : item.paymentStatus || 'Not submitted'}
                    </span>
                    {item.paymentStatusUpdatedAt && <small>{formatDate(item.paymentStatusUpdatedAt)} · {item.paymentStatusUpdatedBy}</small>}
                  </td>
                  <td><time dateTime={item.createdAt}>{formatDate(item.createdAt)}</time></td>
                  <td>
                    <div className="admin-registration-table__actions">
                      {item.paymentStatus === 'REGISTERED' ? (
                        <button className="admin-registration-table__verify" type="button" disabled={verifyingId === item.id} onClick={() => approve(item)}>
                          {verifyingId === item.id ? 'Approving…' : 'Approve registration'}
                        </button>
                      ) : item.paymentStatus === 'PENDING' && item.hasPaymentScreenshot ? (
                        <button className="admin-registration-table__verify" type="button" disabled={verifyingId === item.id} onClick={() => verifyPayment(item)}>
                          {verifyingId === item.id ? 'Verifying…' : 'Verify'}
                        </button>
                      ) : ['VERIFIED', 'APPROVED'].includes(item.paymentStatus) ? (
                        <>
                          <button className="admin-registration-table__share" type="button" onClick={() => shareOnWhatsApp(item)}>Share to WhatsApp</button>
                          {item.paymentMethod !== 'RAZORPAY' && (
                            <button className="admin-registration-table__undo" type="button" onClick={() => openUndo(item)}>{item.paymentStatus === 'APPROVED' ? 'Undo approval' : 'Undo verify'}</button>
                          )}
                        </>
                      ) : null}
                      <button className="admin-registration-table__delete" type="button" onClick={() => openDelete(item)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : !error ? <p className="admin-empty-state">{PANEL.empty}</p> : null}

      {totalPages > 1 && (
        <nav className="admin-submissions__pagination" aria-label={`${PANEL.title} pages`}>
          <button type="button" onClick={() => changePage(page - 1)} disabled={isLoading || page === 1}>Previous</button>
          <span>Page {page} of {totalPages}</span>
          <button type="button" onClick={() => changePage(page + 1)} disabled={isLoading || page >= totalPages}>Next</button>
        </nav>
      )}

      {undoItem && (
        <div className="admin-verification-dialog" role="dialog" aria-modal="true" aria-labelledby="undo-verification-title" onMouseDown={(event) => { if (event.target === event.currentTarget) closeUndo() }}>
          <form className="admin-verification-dialog__card" onSubmit={undoVerification}>
            <p className="section-kicker">Protected action</p>
            <h2 id="undo-verification-title">{undoItem.paymentStatus === 'APPROVED' ? 'Undo registration approval?' : 'Undo payment verification?'}</h2>
            <p>This will return <strong>{undoItem.fullName}</strong>&apos;s {undoItem.paymentStatus === 'APPROVED' ? 'registration to Received' : 'payment to Pending'}. Enter your current admin password to continue.</p>
            <label>
              <span>Admin password</span>
              <input type="password" value={undoPassword} maxLength="256" autoComplete="current-password" autoFocus required onChange={(event) => setUndoPassword(event.target.value)} />
            </label>
            {undoError && <p className="admin-verification-dialog__error" role="alert">{undoError}</p>}
            <div className="admin-verification-dialog__actions">
              <button type="button" onClick={closeUndo} disabled={isUndoing}>Cancel</button>
              <button type="submit" disabled={isUndoing || !undoPassword}>{isUndoing ? 'Checking…' : 'Undo verification'}</button>
            </div>
          </form>
        </div>
      )}

      {deleteItem && (
        <div className="admin-verification-dialog" role="dialog" aria-modal="true" aria-labelledby="delete-registration-title" onMouseDown={(event) => { if (event.target === event.currentTarget) closeDelete() }}>
          <form className="admin-verification-dialog__card" onSubmit={deleteRegistration}>
            <p className="section-kicker">Protected action</p>
            <h2 id="delete-registration-title">Delete registration?</h2>
            <p>This permanently deletes <strong>{deleteItem.fullName}</strong>&apos;s registration{deleteItem.hasPaymentScreenshot ? ' and payment proof' : ''}. Enter your current admin password to continue.</p>
            <label>
              <span>Admin password</span>
              <input type="password" value={deletePassword} maxLength="256" autoComplete="current-password" autoFocus required onChange={(event) => setDeletePassword(event.target.value)} />
            </label>
            {deleteError && <p className="admin-verification-dialog__error" role="alert">{deleteError}</p>}
            <div className="admin-verification-dialog__actions">
              <button type="button" onClick={closeDelete} disabled={isDeleting}>Cancel</button>
              <button type="submit" disabled={isDeleting || !deletePassword}>{isDeleting ? 'Deleting…' : 'Delete permanently'}</button>
            </div>
          </form>
        </div>
      )}
    </section>
  )
}
