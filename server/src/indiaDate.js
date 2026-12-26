// Shared by the browser and WhatsApp templates. Keep month names exactly three letters.
const calendar = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
})

export function formatIndiaDate(value, fallback = '—') {
  const date = new Date(value)
  if (value == null || Number.isNaN(date.getTime())) return fallback
  const parts = Object.fromEntries(calendar.formatToParts(date).map(part => [part.type, part.value]))
  return `${parts.day}/${parts.month}/${parts.year}`
}
