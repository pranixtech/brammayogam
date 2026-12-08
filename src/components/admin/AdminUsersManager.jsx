import { useEffect, useRef, useState } from 'react'
import { getCountryName } from '../../data/countries'
import { getAdminUsers, setAdminUserAccess } from '../../services/adminUsersApi'

function formatDate(value) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })
}

function formatPhone(value) {
  return value ? `+${value}` : '—'
}

export function AdminUsersManager() {
  const [searchInput, setSearchInput] = useState('')
  const [page, setPage] = useState(1)
  const [users, setUsers] = useState([])
  const [hasMore, setHasMore] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [editingId, setEditingId] = useState('')
  const [reason, setReason] = useState('')
  const [busyId, setBusyId] = useState('')
  const [message, setMessage] = useState({ type: '', text: '' })
  const activeRequest = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    activeRequest.current = controller
    const timer = window.setTimeout(() => {
      getAdminUsers(searchInput.trim(), page, controller.signal)
        .then((payload) => {
          if (controller.signal.aborted) return
          setUsers(payload.users)
          setHasMore(payload.hasMore)
          setMessage({ type: '', text: '' })
        })
        .catch((error) => {
          if (controller.signal.aborted || error.name === 'AbortError') return
          setUsers([])
          setHasMore(false)
          setMessage({ type: 'error', text: error.message })
        })
        .finally(() => { if (!controller.signal.aborted) setIsLoading(false) })
    }, searchInput.trim() ? 250 : 0)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
      if (activeRequest.current === controller) activeRequest.current = null
    }
  }, [searchInput, page])

  const changeSearch = (value) => {
    activeRequest.current?.abort()
    setIsLoading(true)
    setPage(1)
    setSearchInput(value)
    setEditingId('')
  }

  const updateUser = async (user, blocked) => {
    setBusyId(user.id)
    setMessage({ type: '', text: '' })
    try {
      const payload = await setAdminUserAccess(user.id, blocked, blocked ? reason : '')
      setUsers((current) => current.map((item) => item.id === user.id ? payload.user : item))
      setEditingId('')
      setReason('')
      setMessage({ type: 'success', text: blocked ? `${user.fullName} was blocked.` : `${user.fullName} can sign in again.` })
    } catch (error) {
      setMessage({ type: 'error', text: error.message })
    } finally { setBusyId('') }
  }

  return (
    <section className="admin-users" aria-labelledby="admin-users-title">
      <div className="admin-upload__heading">
        <div><p className="section-kicker">Accounts</p><h2 id="admin-users-title">Registered users</h2></div>
        <p>Search accounts and manage sign-in access. A blocked user sees the reason when they try to sign in.</p>
      </div>

      <div className="admin-users__search" role="search">
        <label htmlFor="admin-users-search">Filter users</label>
        <div>
          <input id="admin-users-search" type="search" value={searchInput} maxLength={100} placeholder="Name, phone, WhatsApp, email, city, country or registration ID" onChange={(event) => changeSearch(event.target.value)} />
          {searchInput && <button type="button" onClick={() => changeSearch('')}>Clear</button>}
        </div>
      </div>

      {message.text && <p className={`admin-message admin-message--${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>{message.text}</p>}
      {isLoading ? <p className="admin-empty-state" role="status">Loading users…</p> : users.length ? (
        <div className="admin-users__list">
          {users.map((user) => (
            <article className="admin-users__card" key={user.id}>
              <header>
                <div><h3>{user.fullName}</h3><span>{user.registrationCode}</span></div>
                <strong className={`admin-users__status${user.isBlocked ? ' is-blocked' : ''}`}>{user.isBlocked ? 'Blocked' : 'Active'}</strong>
              </header>
              <dl>
                <div><dt>Mobile</dt><dd>{formatPhone(user.phone)}</dd></div>
                <div><dt>WhatsApp</dt><dd>{formatPhone(user.whatsappNumber)}</dd></div>
                <div><dt>Email</dt><dd>{user.email || '—'}</dd></div>
                <div><dt>Location</dt><dd>{[user.city, user.country && (getCountryName(user.country) || user.country)].filter(Boolean).join(', ') || '—'}</dd></div>
                <div><dt>Registered</dt><dd>{formatDate(user.createdAt)}</dd></div>
              </dl>
              {user.isBlocked && <p className="admin-users__reason"><strong>Block reason:</strong> {user.blockedReason}<small>Blocked {formatDate(user.blockedAt)}{user.blockedBy ? ` by ${user.blockedBy}` : ''}</small></p>}
              <div className="admin-users__actions">
                {user.isBlocked ? <button type="button" disabled={busyId === user.id} onClick={() => updateUser(user, false)}>{busyId === user.id ? 'Updating…' : 'Unblock user'}</button>
                  : <button type="button" disabled={busyId === user.id} onClick={() => { setEditingId(user.id); setReason('') }}>Block user</button>}
              </div>
              {editingId === user.id && !user.isBlocked && (
                <form className="admin-users__block" onSubmit={(event) => { event.preventDefault(); updateUser(user, true) }}>
                  <label htmlFor={`block-reason-${user.id}`}>Reason shown to this user at login *</label>
                  <textarea id={`block-reason-${user.id}`} value={reason} minLength={3} maxLength={500} rows={3} required placeholder="Explain why this account is blocked" onChange={(event) => setReason(event.target.value)} />
                  <div>
                    <button type="submit" disabled={busyId === user.id || reason.trim().length < 3}>{busyId === user.id ? 'Blocking…' : 'Confirm block'}</button>
                    <button type="button" disabled={busyId === user.id} onClick={() => { setEditingId(''); setReason('') }}>Cancel</button>
                  </div>
                </form>
              )}
            </article>
          ))}
        </div>
      ) : <p className="admin-empty-state">No registered users found.</p>}

      {!isLoading && (page > 1 || hasMore) && <nav className="admin-users__pagination" aria-label="User pages">
        <button type="button" disabled={page === 1} onClick={() => { setPage((current) => current - 1); setIsLoading(true) }}>Previous</button>
        <span>Page {page}</span>
        <button type="button" disabled={!hasMore} onClick={() => { setPage((current) => current + 1); setIsLoading(true) }}>Next</button>
      </nav>}
    </section>
  )
}
