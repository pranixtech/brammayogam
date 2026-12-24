import { ClassLinkAction, ClassLinkDialog, WhatsAppIcon } from './ClassLinkDialog'
import { useEffect, useState } from 'react'
import { getCountryName } from '../../data/countries'
import { formatPaymentAmount } from '../../utils/paymentAmount'
import {
  approveRegistration,
  deleteAdminRegistration,
  getAdminRegistrations,
  undoRegistrationPaymentVerification,
  verifyRegistrationPayment,
} from '../../services/submissionsApi'

const PANEL = {
  title: 'Online class registrations',
  description: 'Search registrations, approve new entries, and review earlier payment proofs.',
  empty: 'No online class registrations match these filters.',
}

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

export function AdminSubmissionsPanel({ kind, focusRegistrationId = '' }) {
  const [linkScope, setLinkScope] = useState(null)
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
  const [classes, setClasses] = useState([])
  const [classId, setClassId] = useState('')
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
  useEffect(() => {
    const controller = new AbortController()
    getAdminRegistrations({ page, search, classId, paymentStatus, dateFrom, dateTo, sortBy, sortDirection }, controller.signal)
      .then((payload) => {
        setItems(payload.registrations)
        setClasses(payload.classes)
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
  }, [classId, dateFrom, dateTo, page, paymentStatus, refreshKey, search, sortBy, sortDirection])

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

  useEffect(() => {
    if (linkScope || isLoading || !items.some(item => ['SENDING', 'QUEUED'].includes(item.classLink?.status))) return
    const timer = setTimeout(() => setRefreshKey(key => key + 1), 3000)
    return () => clearTimeout(timer)
  }, [items, isLoading, linkScope])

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
    refresh()
    setSearch(searchInput.trim())
  }
  const clearFilters = () => {
    setSearchInput('')
    setSearch('')
    setClassId('')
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
            <option value="VERIFIED">Payment verified</option>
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
        {(search || classId || paymentStatus || dateFrom || dateTo || sortBy !== 'createdAt' || sortDirection !== 'desc') && <button className="admin-registration-filters__clear" type="button" onClick={clearFilters}>Clear filters</button>}
      </div>

      {error && <p className="admin-message admin-message--error" role="alert">{error}</p>}
      {message && <p className="admin-message admin-message--success" role="status">{message}</p>}
      <div className="class-link-bar">
        <div>
          <p className="admin-submissions__count">{total} submission{total === 1 ? '' : 's'}</p>
          <small>{searchInput.trim() !== search ? 'Apply your search before sending.' : 'Select a class to send links to approved and verified registrations.'}</small>
        </div>
        <label>Filter by class
          <select
            aria-label="Filter by class"
            value={classId}
            onChange={(event) => {
              setClassId(event.target.value)
              changePage(1)
            }}
          >
            <option value="">All classes</option>
            {classes.map(({ id, title }) => (
              <option key={id ?? 'general'} value={id ?? 'general'}>
                {id == null ? 'General enquiry' : `${title} (#${id})`}
              </option>
            ))}
          </select>
        </label>
        <button className="class-link-send" type="button" disabled={isLoading || !total || !classId || classId === 'general' || searchInput.trim() !== search}
          onClick={() => setLinkScope({ filters: { classId, search, paymentStatus, dateFrom, dateTo } })}>
          <WhatsAppIcon />Send to filtered class
        </button>
      </div>
      {linkScope && <ClassLinkDialog scope={linkScope} onClose={() => { setLinkScope(null); refresh() }} />}

      {(classes.length > 0 || classId || items.length > 0) && (
        <div className="admin-registration-table-wrap">
          <table className="admin-registration-table">
            <thead>
              <tr>
                <th>ID</th>
                <th><button type="button" onClick={() => changeSort('fullName')}>Registrant <span>{sortIndicator('fullName')}</span></button></th>
                <th>WhatsApp link</th>
                <th>Contact</th>
                <th>
                  <button type="button" onClick={() => changeSort('classTitle')}>Class <span>{sortIndicator('classTitle')}</span></button>
                </th>
                <th>Location</th>
                <th>Fee / payment</th>
                <th>Proof</th>
                <th><button type="button" onClick={() => changeSort('paymentStatus')}>Status <span>{sortIndicator('paymentStatus')}</span></button></th>
                <th><button type="button" onClick={() => changeSort('createdAt')}>Submitted <span>{sortIndicator('createdAt')}</span></button></th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {!isLoading && items.map((item) => (
                <tr className={String(item.id) === notificationTargetId ? 'is-notification-target' : undefined} id={`admin-registration-${item.id}`} key={item.id}>
                  <td>#{item.id}</td>
                  <td><strong>{item.fullName}</strong>{item.attendeeRelation && item.attendeeRelation !== 'SELF' && <small>{item.attendeeRelation.charAt(0) + item.attendeeRelation.slice(1).toLowerCase()} · Paid by {item.payerName || 'Account holder'}</small>}{item.userId && <small>Account #{item.userId}</small>}{item.message && <small title={item.message}>{item.message}</small>}</td>
                  <td><ClassLinkAction item={item} onOpen={() => setLinkScope({ registrationId: item.id, filters: { classId: item.classId } })} /></td>
                  <td><a href={`mailto:${item.email}`}>{item.email}</a><a href={`tel:${item.phone.replace(/[^\d+]/g, '')}`}>{item.phone}</a>{item.attendeePhone && item.attendeePhone !== item.phone && <small>Attendee: {item.attendeePhone}</small>}</td>
                  <td>{item.classTitle || 'General enquiry'}</td>
                  <td>{item.city || '—'}<small>{getCountryName(item.country)}</small></td>
                  <td>
                    {item.paymentMethod || 'No payment collected'}
                    {item.feeAmount != null && <small>Fee: {formatPaymentAmount(item.feeAmount, item.currency)}</small>}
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
                      ) : ['VERIFIED', 'APPROVED'].includes(item.paymentStatus) && item.paymentMethod !== 'RAZORPAY' ? (
                        <button className="admin-registration-table__undo" type="button" onClick={() => openUndo(item)}>{item.paymentStatus === 'APPROVED' ? 'Undo approval' : 'Undo verify'}</button>
                      ) : null}
                      <button className="admin-registration-table__delete" type="button" onClick={() => openDelete(item)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {isLoading ? (
        <p className="admin-empty-state" role="status">Loading submissions…</p>
      ) : !error && !items.length && <p className="admin-empty-state">{PANEL.empty}</p>}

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
