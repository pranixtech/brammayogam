import { formatIndiaDate as displayDate } from '../../server/src/indiaDate.js'

const timeZone = 'Asia/Kolkata'
const options = { timeZone, timeStyle: 'short', hour12: true }
const english = new Intl.DateTimeFormat('en-IN', options)
const tamil = new Intl.DateTimeFormat('ta-IN', options)

export function formatIndiaTime(value, language = 'en') {
  const day = displayDate(value)
  if (day === '—') return day
  const time = (language === 'ta' ? tamil : english).format(new Date(value))
  return `${day}, ${time} IST`
}

export function formatIndiaDate(value) {
  return displayDate(value)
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
