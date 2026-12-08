import { useState } from 'react'
import { request } from '../../services/apiClient'
import { editableValue } from '../../i18n/localizedContent'

export function AdminTranslationsEditor({ item, resource, fields, onSaved }) {
  const [isOpen, setIsOpen] = useState(false)
  const [values, setValues] = useState({ en: {}, ta: {} })
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')
  const open = () => {
    setValues(Object.fromEntries(['en', 'ta'].map((language) => [language,
      Object.fromEntries(fields.map(({ key }) => [key, editableValue(item, key, language)])),
    ])))
    setError('')
    setIsOpen(true)
  }
  const save = async (event) => {
    event.preventDefault()
    setIsSaving(true)
    setError('')
    try {
      const { translations } = await request(`/api/admin/content-translations/${resource}/${item.id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ translations: values }),
      })
      onSaved({ ...item, ...translations.en, translations })
      setIsOpen(false)
    } catch (requestError) { setError(requestError.message) }
    finally { setIsSaving(false) }
  }
  if (!isOpen) return <button type="button" onClick={open}>Edit Tamil / English</button>
  return (
    <form className="admin-translations-editor" onSubmit={save}>
      <p>Enter both languages for each field, or leave optional fields empty in both.</p>
      <div className="admin-i18n-grid">
        {['en', 'ta'].map((language) => (
          <fieldset className="admin-i18n-panel" key={language} lang={language}>
            <legend>{language === 'ta' ? 'தமிழ்' : 'English'}</legend>
            {fields.map(({ key, label, required, maxLength }) => (
              <label key={key}><span>{label}{required && ' *'}</span>
                <textarea value={values[language][key]} required={required} maxLength={maxLength} rows={key === 'description' ? 4 : 2}
                  onChange={(event) => setValues((current) => ({ ...current, [language]: { ...current[language], [key]: event.target.value } }))} />
              </label>
            ))}
          </fieldset>
        ))}
      </div>
      {error && <p role="alert">{error}</p>}
      <button type="submit" disabled={isSaving}>{isSaving ? 'Saving…' : 'Save languages'}</button>
      <button type="button" disabled={isSaving} onClick={() => setIsOpen(false)}>Cancel</button>
    </form>
  )
}
