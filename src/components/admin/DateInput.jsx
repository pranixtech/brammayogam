import { useState } from 'react'
import { formatIndiaDate } from '../../utils/indiaTime'
import '../../styles/date-input.css'

// Keep native calendar, form validation and ISO values. Reveal native segments for keyboard editing.
export default function DateInput({ type = 'date', value, defaultValue, onChange, ...props }) {
  const [local, setLocal] = useState(defaultValue ?? '')
  const [editing, setEditing] = useState(false)
  const [day, time] = (value ?? local).split('T')
  const display = day ? formatIndiaDate(day) : 'DD/MMM/YYYY'
  return (
    <span className="date-input">
      <input {...props} type={type} value={value ?? local}
        onChange={event => {
          if (value == null) setLocal(event.target.value)
          onChange?.(event)
        }}
        onKeyDown={event => {
          if (event.key !== 'Tab') setEditing(true)
        }}
        onPointerDown={() => setEditing(false)}
        onClick={event => {
          const input = event.currentTarget
          if (event.detail && input.showPicker && !input.matches(':disabled')) {
            try { input.showPicker() } catch { setEditing(true) }
          }
        }}
        onBlur={() => setEditing(false)}
      />
      {!editing && <span aria-hidden="true" className="date-input__display">
        {display}{type === 'datetime-local' && ' · ' + (time || 'HH:MM')}
      </span>}
    </span>
  )
}
