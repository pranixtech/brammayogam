import { useEffect, useState } from 'react'
import { request } from '../../services/apiClient'

const base = '/api/admin/class-recordings'

export function AdminClassRecordings() {
  const [classes, setClasses] = useState(null)
  const [classId, setClassId] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request(base, { signal: controller.signal })
      .then((data) => setClasses(data.classes))
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [])

  const selected = classes?.find((item) => item.id === classId)
  return (
    <section className="recordings-admin">
      <label className="recordings-field">Choose a class
        <select value={classId} onChange={(event) => setClassId(event.target.value)} disabled={!classes?.length || busy}>
          <option value="">{classes ? classes.length ? 'Select a class…' : 'No classes yet' : 'Loading classes…'}</option>
          {classes?.map((item) => <option key={item.id} value={item.id}>{item.title} · #{item.id}{item.archived ? ' (archived)' : ''}</option>)}
        </select>
      </label>
      {error && <p role="alert">{error}</p>}
      {selected
        ? <RecordingManager key={classId} course={selected} busy={busy} setBusy={setBusy} />
        : <p>Choose a current or archived class to upload videos and confirm attendance.</p>}
    </section>
  )
}

function RecordingManager({ course, busy, setBusy }) {
  const path = base + '/classes/' + course.id
  const [people, setPeople] = useState(null)
  const [videos, setVideos] = useState([])
  const [search, setSearch] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [uploading, setUploading] = useState(false)
  const [preview, setPreview] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    request(path, { signal: controller.signal })
      .then(({ recordings, registrations }) => {
        setVideos(recordings)
        setPeople(registrations)
      })
      .catch((err) => { if (!controller.signal.aborted) setError(err.message) })
    return () => controller.abort()
  }, [path])

  async function save(action) {
    setError('')
    setMessage('')
    setBusy(true)
    try {
      await action()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
      setUploading(false)
    }
  }

  function upload(event) {
    event.preventDefault()
    const form = event.currentTarget
    const body = new FormData(form)
    if (body.get('video').size > 200 * 1024 * 1024) {
      setMessage('')
      setError('Choose a video up to 200 MB.')
      return
    }
    setUploading(true)
    save(async () => {
      const { recording } = await request(path, { method: 'POST', body })
      setVideos((items) => [recording, ...items])
      form.reset()
      setMessage('Recording uploaded. Confirmed attendees can watch it now.')
    })
  }

  function remove(video) {
    if (!window.confirm('Permanently delete this recording from ' + course.title + '?')) return
    save(async () => {
      await request(base + '/' + video.id, { method: 'DELETE' })
      setVideos((items) => items.filter((item) => item.id !== video.id))
      setMessage('Recording deleted.')
    })
  }

  function mark(person, attended) {
    save(async () => {
      await request(path + '/attendance/' + person.id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ attended }),
      })
      setPeople((items) => items.map((item) => item.id === person.id ? { ...item, attended } : item))
      setMessage(person.name + (attended ? ' marked as attended.' : ' removed from attendance.'))
    })
  }

  if (!people) return error ? <p role="alert">{error}</p> : <p role="status">Loading class…</p>
  const matches = people.filter((person) =>
    [person.name, person.phone, person.payerName, '#' + person.id].join(' ').toLowerCase().includes(search.trim().toLowerCase()),
  )

  return (
    <>
      {error && <p role="alert">{error}</p>}
      {message && <p className="recordings-success" role="status">{message}</p>}
      <div className="recordings-workspace">
        <div className="recordings-panel">
          <h2>Class videos</h2>
          <form onSubmit={upload}>
            <label className="recordings-field">Recording title (optional)
              <input name="title" placeholder="e.g. Day 1 · Morning session" maxLength={160} disabled={busy} />
            </label>
            <label className="recordings-field">Video file
              <input name="video" type="file" accept="video/mp4,video/webm" required disabled={busy} />
              <small>MP4 or WebM · Up to 200 MB per video</small>
            </label>
            <button type="submit" className="admin-button admin-button--primary" disabled={busy}>
              {uploading ? 'Uploading…' : 'Upload video'}
            </button>
          </form>
          {videos.map((video) => (
            <div className="recordings-file" key={video.id}>
              <strong>{video.title || course.title}</strong>
              <small>{new Date(video.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}</small>
              <div>
                <button type="button" onClick={() => setPreview(preview === video.id ? null : video.id)}>
                  {preview === video.id ? 'Close preview' : 'Preview'}
                </button>
                <button type="button" disabled={busy} onClick={() => remove(video)}>Delete</button>
              </div>
              {preview === video.id && <video controls playsInline src={base + '/' + video.id + '/video'} aria-label={video.title || course.title} />}
            </div>
          ))}
        </div>
        <div className="recordings-panel">
          <h2>Attendance <span>{people.filter((item) => item.attended).length} / {people.length}</span></h2>
          <p>Mark approved or verified attendees to share all videos for this class. Changes save immediately.</p>
          <p>For family bookings, the booking account has access while any member is marked as attended.</p>
          <label className="recordings-field">Find a registration
            <input type="search" value={search} placeholder="Name, phone or registration ID" onChange={(event) => setSearch(event.target.value)} />
          </label>
          {!people.length ? <p>No approved or verified registrations yet.</p> : !matches.length && <p>No matching registrations.</p>}
          <div className="recordings-roster">
            {matches.map((person) => (
              <label className="recordings-person" key={person.id}>
                <span><strong>{person.name}</strong>
                  <small>#{person.id} · {person.phone}</small>
                  {person.accountId && <small>Account #{person.accountId}{person.relation !== 'SELF' && ' · ' + person.payerName + ' (' + person.relation.toLowerCase() + ' booking)'}</small>}
                </span>
                {person.accountId
                  ? <span><input type="checkbox" checked={person.attended} disabled={busy} onChange={(event) => mark(person, event.target.checked)} /> Attended</span>
                  : <small>No linked account</small>}
              </label>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
