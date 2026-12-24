const timeZone = 'Asia/Kolkata'

function formatters(locale) {
  const date = { timeZone, dateStyle: 'medium' }
  return {
    day: new Intl.DateTimeFormat(locale, date),
    time: new Intl.DateTimeFormat(locale, { ...date, timeStyle: 'short', hour12: true }),
  }
}

const english = formatters('en-IN')
const tamil = formatters('ta-IN')

export function formatIndiaTime(value, language = 'en') {
  const date = new Date(value)
  if (value == null || Number.isNaN(date.getTime())) return '—'
  // Some browsers abbreviate Kolkata as GMT+5:30. Always show the same IST label.
  return (language === 'ta' ? tamil : english).time.format(date) + ' IST'
}

export function formatIndiaDate(value, language = 'en') {
  const date = new Date(value)
  if (value == null || Number.isNaN(date.getTime())) return '—'
  return (language === 'ta' ? tamil : english).day.format(date)
}

// datetime-local has no zone. Convert both directions without the administrator's device offset.
const inputFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})

export function indiaTimeInput(value) {
  if (value == null || value === '') return ''
  const parts = Object.fromEntries(inputFormatter.formatToParts(new Date(value)).map(part => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`
}

export function parseIndiaTime(value) {
  return new Date(value ? value + '+05:30' : NaN)
}
