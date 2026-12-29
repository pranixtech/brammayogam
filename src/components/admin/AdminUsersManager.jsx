import UserId from '../common/UserId'
import { useEffect, useRef, useState } from 'react'
import { getCountryName } from '../../data/countries'
import { getUsers, setAdminUserAccess } from '../../services/adminUsersApi'
import { formatIndiaTime } from '../../utils/indiaTime'

function formatPhone(value) {
  return value ? `+${value.replace(/^\+/, '')}` : '—'
}

export function AdminUsersManager({ staff = false, onExpired }) {
  const [type, setType] = useState('all')
  const [total, setTotal] = useState(0)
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
      getUsers({ search: searchInput.trim(), page, type, staff, signal: controller.signal })
        .then((payload) => {
          if (controller.signal.aborted) return
          setTotal(payload.total)
          setUsers(payload.users)
          setHasMore(payload.hasMore)
          setMessage({ type: '', text: '' })
        })
        .catch((error) => {
          if (controller.signal.aborted || error.name === 'AbortError') return
          if (error.status === 401 && onExpired) return onExpired()
          setTotal(0)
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
  }, [searchInput, page, type, staff, onExpired])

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
      setUsers((current) => current.map((item) => item.id === user.id ? { ...item, ...payload.user } : item))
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
        <h2 id="admin-users-title">Users</h2>
        <p>Search registered accounts and guest contacts. {staff ? 'Open a profile’s activity to see its history.' : 'Only registered accounts can be blocked.'}</p>
      </div>

      <div className="admin-users__search" role="search">
        <div className="admin-users__filters" role="group" aria-label="User type">
          {Object.entries({ all: 'All', registered: 'Registered', guests: 'Guests' }).map(([key, label]) => (
            <button type="button" key={key} aria-pressed={type === key} onClick={() => {
              if (key !== type) { changeSearch(searchInput); setType(key) }
            }}>{label}</button>
          ))}
        </div>
        <label htmlFor="admin-users-search">Search users</label>
        <div>
          <input id="admin-users-search" type="search" value={searchInput} maxLength={100} placeholder="Name, phone, email, city, country or BY ID" onChange={(event) => changeSearch(event.target.value)} />
          {searchInput && <button type="button" onClick={() => changeSearch('')}>Clear</button>}
        </div>
      </div>

      {!isLoading && <p className="admin-users__count">{total} {total === 1 ? 'result' : 'results'}</p>}
      {message.text && <p className={`admin-message admin-message--${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>{message.text}</p>}
      {isLoading ? <p className="admin-empty-state" role="status">Loading users…</p> : users.length ? (
        <div className="admin-users__list">
          {users.map((user) => (
            <article className="admin-users__card" key={user.guest ? JSON.stringify([user.fullName, user.phone, user.email]) : user.id}>
              <header>
                <div><h3>{user.fullName}</h3><UserId code={user.registrationCode} /></div>
                {!user.guest && <strong className={`admin-users__status${user.isBlocked ? ' is-blocked' : ''}`}>{user.isBlocked ? 'Blocked' : 'Active'}</strong>}
              </header>
              <dl>
                <div><dt>Mobile</dt><dd>{formatPhone(user.phone)}</dd></div>
                <div><dt>WhatsApp</dt><dd>{formatPhone(user.whatsappNumber)}</dd></div>
                <div><dt>Email</dt><dd>{user.email || '—'}</dd></div>
                <div><dt>Location</dt><dd>{[user.city, user.country && (getCountryName(user.country, 'en') || user.country)].filter(Boolean).join(', ') || '—'}</dd></div>
                <div><dt>{user.guest ? 'First seen' : 'Registered'}</dt><dd>{formatIndiaTime(user.createdAt)}</dd></div>
              </dl>
              {user.activities.length > 0 && <details className="admin-users__activity">
                <summary>Activity ({user.activities.length})</summary>
                <ul>{user.activities.map((entry, index) => (
                  <li key={index}>
                    <strong>{entry.kind}</strong>{entry.title && ' · ' + entry.title}
                    {entry.name && entry.name !== user.fullName && <small>{entry.name}</small>}
                    <small>{formatIndiaTime(entry.date)} · {entry.confirmed ? 'Confirmed' : 'Unconfirmed'}</small>
                    {entry.staff && <small>Added by {entry.staff}</small>}
                  </li>
                ))}</ul>
              </details>}
              {!staff && !user.guest && <>
              {user.isBlocked && <p className="admin-users__reason"><strong>Block reason:</strong> {user.blockedReason}<small>Blocked {formatIndiaTime(user.blockedAt)}{user.blockedBy ? ` by ${user.blockedBy}` : ''}</small></p>}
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
              </>}
            </article>
          ))}
        </div>
      ) : <p className="admin-empty-state">No matching users found.</p>}

      {!isLoading && (page > 1 || hasMore) && <nav className="admin-users__pagination" aria-label="User pages">
        <button type="button" disabled={page === 1} onClick={() => { setPage((current) => current - 1); setIsLoading(true) }}>Previous</button>
        <span>Page {page}</span>
        <button type="button" disabled={!hasMore} onClick={() => { setPage((current) => current + 1); setIsLoading(true) }}>Next</button>
      </nav>}
    </section>
  )
}
