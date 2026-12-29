import UserId from './common/UserId'
import { useEffect, useState } from 'react'
import { request } from '../services/apiClient'
import { getCountryName } from '../data/countries'
import { formatIndiaTime } from '../utils/indiaTime'
import { WhatsAppIcon } from './admin/ClassLinkDialog'

export default function StaffStudents({ kind, onInvite, onExpired }) {
  const [classId, setClassId] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [refresh, setRefresh] = useState(0)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const query = new URLSearchParams({ kind, classId, search, page, refresh }).toString()
  const current = result?.query === query ? result : null
  useEffect(() => {
    const controller = new AbortController()
    const timer = setTimeout(() => {
      request('/api/staff/students?' + query, { signal: controller.signal })
        .then(data => {
          if (!controller.signal.aborted) {
            setError('')
            setResult({ ...data, query })
          }
        }).catch(err => {
          if (controller.signal.aborted) return
          if (err.status === 401) onExpired()
          else setError(err.message)
        })
    }, 200)
    return () => { clearTimeout(timer); controller.abort() }
  }, [query, onExpired])

  function invite(student) {
    onInvite({ staff: true, filters: { kind, classId: student?.programId || classId, search },
      registrationId: student?.id })
  }
  return (
    <section className="staff-box">
      <div className="staff-row staff-heading">
        <h2>Confirmed students</h2>
        <button className="staff-secondary" onClick={() => setRefresh(refresh + 1)}>Refresh</button>
      </div>
      <div className="staff-grid">
        <label>{kind === 'class' ? 'Class' : 'Deeksha program'}
          <select value={classId} onChange={e => { setClassId(e.target.value); setPage(1) }}>
            <option value="">All programs</option>
            {result?.programs.map(p => <option key={p.id} value={p.id}>{p.title} · #{p.id}</option>)}
          </select>
        </label>
        <label>Search students
          <input type="search" maxLength={100} placeholder="User ID, name, phone, email or city" value={search}
            onChange={e => { setSearch(e.target.value); setPage(1) }} />
        </label>
      </div>
      {!classId ? <small>Select a program to invite all matching students.</small>
        : current?.students.some(s => s.active) && <button className="staff-invite" onClick={() => invite()}>
          <WhatsAppIcon /> WhatsApp all matches
        </button>}
      {error ? <p role="alert">{error}</p> : !current ? <p role="status">Loading students…</p>
        : !current.students.length && <p>No matching students.</p>}
      {current?.students.map(student => (
        <article key={student.id + '-' + student.programId} className="staff-row">
          <div>
            <strong>{student.name}</strong>
            <UserId code={student.registrationCode} payer={student.family} />
            <small>{student.title} · #{student.id}</small>
            <small>{[student.phone && '+' + student.phone, student.email].filter(Boolean).join(' · ')}</small>
            <small>{[student.city, getCountryName(student.country, 'en'), formatIndiaTime(student.createdAt)].filter(Boolean).join(' · ')}</small>
          </div>
          {student.active && student.phone
            ? <button className="staff-invite" onClick={() => invite(student)}><WhatsAppIcon /> WhatsApp</button>
            : <small>{student.active ? 'No valid WhatsApp number' : 'Program inactive'}</small>}
        </article>
      ))}
      {(page > 1 || current?.more) && <div className="staff-row">
        <button disabled={page === 1} onClick={() => setPage(page-1)}>Previous</button>
        <span>Page {page}</span>
        <button disabled={!current?.more} onClick={() => setPage(page+1)}>Next</button>
      </div>}
    </section>
  )
}
