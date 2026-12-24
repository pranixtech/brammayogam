export function cleanMeetingUrl(value) {
  const url = String(value ?? '').trim()
  if (!url) return ''
  try {
    const parsed = new URL(url)
    if (parsed.username || parsed.password) return null
    const host = parsed.hostname.toLowerCase()
    const isZoom = host === 'zoom.us' || host.endsWith('.zoom.us')
    const isGoogleMeet = host === 'meet.google.com'
    return parsed.protocol === 'https:' && (isZoom || isGoogleMeet) ? parsed.toString() : null
  } catch {
    return null
  }
}
