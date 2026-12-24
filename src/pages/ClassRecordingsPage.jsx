import { useEffect, useState } from 'react'
import { useLanguage } from '../i18n/useLanguage'
import { request } from '../services/apiClient'

export function ClassRecordingsPage() {
  const { t, language } = useLanguage()
  const [videos, setVideos] = useState(null)
  const [selected, setSelected] = useState(0)
  const [failed, setFailed] = useState(false)
  const [playbackError, setPlaybackError] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request('/api/class-recordings', { signal: controller.signal })
      .then(({ recordings }) => setVideos(recordings))
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [])

  const current = videos?.[selected]
  const className = (video) => language === 'ta' && video.classTitleTa ? video.classTitleTa : video.classTitle
  const date = (video) => new Date(video.createdAt).toLocaleDateString(language === 'ta' ? 'ta-IN' : 'en-IN', { dateStyle: 'medium' })

  return (
    <section className="recordings-page" aria-labelledby="recordings-heading">
      <h1 id="recordings-heading">{t('navigation.recordings')}</h1>
      <p>{t('recordings.intro')}</p>
      {failed ? <p role="alert">{t('recordings.error')}</p> : !videos && <p role="status">{t('recordings.loading')}</p>}
      {videos?.length === 0 && (
        <div className="recordings-panel recordings-empty">
          <h2>{t('recordings.empty')}</h2>
          <p>{t('recordings.help')}</p>
        </div>
      )}
      {current && (
        <div className="recordings-library">
          <article className="recordings-panel recordings-player">
            <video key={current.id} src={`/api/class-recordings/${current.id}/video`}
              controls playsInline controlsList="nodownload" preload="metadata"
              aria-label={current.title || className(current)} onError={() => setPlaybackError(true)} />
            {playbackError && <p role="alert">{t('recordings.playbackError')}</p>}
            <div>
              {current.title && <p className="recordings-caption">{className(current)}</p>}
              <h2>{current.title || className(current)}</h2>
              <small>{t('recordings.added')} · {date(current)}</small>
            </div>
          </article>
          {videos.length > 1 && (
            <div className="recordings-panel recordings-playlist">
              {videos.map((video, index) => (
                <button key={video.id} type="button" aria-pressed={index === selected}
                  onClick={() => { if (index !== selected) { setSelected(index); setPlaybackError(false) } }}>
                  <span aria-hidden="true">{index === selected ? '▶' : index + 1}</span>
                  <span><strong>{video.title || className(video)}</strong>
                    <small>{video.title && className(video) + ' · '}{date(video)}</small>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  )
}
