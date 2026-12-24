import { useEffect, useRef } from 'react'

function keyFor(viewer, recordingId) {
  return 'recording-progress:' + viewer + ':' + recordingId
}

export function savedPosition(viewer, recordingId) {
  if (!viewer) return 0
  try {
    const value = Number(window.localStorage.getItem(keyFor(viewer, recordingId)))
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

// Keep a device-local bookmark per account and session. Access is always checked by the server.
export function useRecordingProgress(viewer, recordingId) {
  const ref = useRef(null)
  useEffect(() => {
    const video = ref.current
    if (!video || !viewer) return
    const key = keyFor(viewer, recordingId)
    let last = savedPosition(viewer, recordingId)
    function restore() {
      if (last && last < video.duration - 3) video.currentTime = last
    }
    function save(event) {
      if (!Number.isFinite(video.duration) || !video.duration || video.error) return
      const time = Math.floor(video.currentTime)
      if (event?.type === 'timeupdate' && Math.abs(time - last) < 5) return
      try {
        if (video.ended || time >= video.duration - 3 || time === 0) window.localStorage.removeItem(key)
        else window.localStorage.setItem(key, String(time))
        last = time
      } catch {
        // Storage can be disabled. Playback should still work.
      }
    }
    if (video.readyState >= 1) restore()
    else video.addEventListener('loadedmetadata', restore, { once: true })
    const events = ['timeupdate', 'pause', 'ended']
    events.forEach(name => video.addEventListener(name, save))
    window.addEventListener('pagehide', save)
    return () => {
      save()
      video.removeEventListener('loadedmetadata', restore)
      events.forEach(name => video.removeEventListener(name, save))
      window.removeEventListener('pagehide', save)
    }
  }, [viewer, recordingId])
  return ref
}
