import { useEffect, useRef, useState } from 'react'
import { useLanguage } from '../../i18n/useLanguage'
import divineMusic from '../../assets/audio/divine.mp3'

export function DivineMusicButton() {
  const { t } = useLanguage()
  const audio = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const label = t(playing ? 'music.pause' : 'music.play')

  useEffect(() => {
    const player = audio.current
    const key = 'brahmam-divine-position'
    // Internal links keep this player mounted. Restore only an explicit reload of this tab.
    function remember() {
      try {
        if (player.paused) sessionStorage.removeItem(key)
        else sessionStorage.setItem(key, String(player.currentTime))
      } catch { /* Storage may be disabled. */ }
    }
    try {
      const position = sessionStorage.getItem(key)
      sessionStorage.removeItem(key)
      if (position !== null && performance.getEntriesByType('navigation')[0]?.type === 'reload') {
        player.currentTime = Number(position)
        player.play().catch(() => { /* Some browsers require another tap after reload. */ })
      }
    } catch { /* Playback still works without storage. */ }
    window.addEventListener('pagehide', remember)
    return () => window.removeEventListener('pagehide', remember)
  }, [])

  async function toggleMusic() {
    const player = audio.current
    if (!player.paused) {
      player.pause()
      return
    }
    setFailed(false)
    if (player.error) player.load()
    try {
      await player.play()
    } catch (error) {
      if (error.name !== 'AbortError') setFailed(true)
    }
  }

  return (
    <>
      <audio ref={audio} src={divineMusic} preload="none" loop
        onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onError={() => { setPlaying(false); setFailed(true) }} />
      <button type="button" className="music-fab" aria-label={label} title={label} onClick={toggleMusic}>
        <svg viewBox="0 0 36 36" fill="currentColor" aria-hidden="true">
          {playing ? (
            <path d="M12 6h4v14h-4zm8 0h4v14h-4z" />
          ) : (
            <path d="M14 7.3 26 4v12.1c0 4.6-8 5.4-8 1.4 0-2.3 2.9-3.8 5.4-3.3V9.3l-6.8 1.9v7.5c0 4.6-8 5.4-8 1.4 0-2.3 2.9-3.8 5.4-3.3z" />
          )}
          <path d="M18 31Q8 31 4 23Q13 23 18 31Q23 23 32 23Q28 31 18 31ZM18 31Q14 27 18 23Q22 27 18 31Z"
            fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" />
        </svg>
      </button>
      {failed && <span className="music-fab-error" role="alert">{t('music.error')}</span>}
    </>
  )
}
