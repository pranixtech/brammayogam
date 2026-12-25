// Both sources are protected by the same server-side recording entitlement.
// Keep one player instance per session and tear down requests on navigation.
export function attachRecordingStream(video, { videoUrl, hlsUrl }, onError) {
  let hls
  let stopped = false
  let usingFile = false
  const events = new AbortController()

  function stop() {
    if (stopped) return
    stopped = true
    events.abort()
    video.pause()
    hls?.destroy()
    video.removeAttribute('src')
    video.load()
  }

  function fail() {
    if (stopped) return
    stop()
    onError()
  }

  function playFile() {
    if (stopped || usingFile) return
    usingFile = true
    const position = video.currentTime
    const resume = !video.paused && !video.ended
    hls?.destroy()
    hls = null
    video.src = videoUrl
    if (position > 0) {
      video.addEventListener('loadedmetadata', () => {
        if (position < video.duration) video.currentTime = position
      }, { once: true, signal: events.signal })
    }
    if (resume) video.play().catch(() => {}) // The browser may require another tap.
  }

  async function start() {
    if (!hlsUrl) return playFile()
    const native = video.canPlayType('application/vnd.apple.mpegurl')
    if (native && (navigator.vendor.includes('Apple') || !window.MediaSource)) {
      video.src = hlsUrl
      return
    }
    const { default: Hls } = await import('hls.js/light')
    if (stopped) return
    if (!Hls.isSupported()) {
      if (native) video.src = hlsUrl
      else playFile()
      return
    }
    hls = new Hls({
      startLevel: 0, // Start small while measuring throughput, then adapt automatically.
      capLevelToPlayerSize: true,
      maxBufferLength: 30,
      maxMaxBufferLength: 45,
      backBufferLength: 20,
    })
    hls.on(Hls.Events.ERROR, (_, error) => {
      if ([401, 403].includes(error.response?.code)) fail()
      else if (error.fatal) playFile()
    })
    hls.loadSource(hlsUrl)
    hls.attachMedia(video)
  }

  video.addEventListener('error', () => usingFile ? fail() : playFile(), { signal: events.signal })
  start().catch(playFile)
  return stop
}
