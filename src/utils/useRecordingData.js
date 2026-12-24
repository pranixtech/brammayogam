import { useEffect, useState } from 'react'
import { request } from '../services/apiClient'
import { nextRecordingDeadline, recordingSnapshot } from './recordingAccess'

// Keep the catalog, open checkout and player in sync with the same server clock.
// Refresh on return from sleep and while a code is in use, including admin extensions.
export function useRecordingData(path) {
  const [result, setResult] = useState({})
  useEffect(() => {
    let controller, timer, refresh, current, offset = 0
    function tick() {
      clearTimeout(timer)
      const now = Date.now() + offset
      setResult({ data: recordingSnapshot(current, now) })
      const next = nextRecordingDeadline(current, now)
      if (Number.isFinite(next)) {
        timer = setTimeout(() => {
          tick()
          load()
        }, Math.min(next - now, 2147483647))
      }
    }
    async function load() {
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      try {
        const data = await request(path, { signal })
        if (signal.aborted) return
        offset = data.serverNow ? data.serverNow - Date.now() : 0
        current = data
        tick()
      } catch (error) {
        if (signal.aborted) return
        if (!current || [401, 403, 404].includes(error.status)) {
          clearTimeout(timer)
          setResult({ error, data: current && recordingSnapshot(current, Date.now() + offset) })
        }
      }
    }
    function resume() {
      if (document.visibilityState === 'visible') load()
    }
    load()
    if (!path.endsWith('/purchases')) {
      document.addEventListener('visibilitychange', resume)
      refresh = setInterval(() => {
        if (current?.classes || (current?.course && !current.course.purchased)) resume()
      }, 30000)
    }
    return () => {
      controller?.abort()
      clearTimeout(timer)
      clearInterval(refresh)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [path])
  return result
}
