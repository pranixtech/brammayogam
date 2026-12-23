const LANGUAGES = ['en', 'ta']

function parseObject(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  if (typeof value !== 'string' || !value.trim()) return null
  try {
    const parsed = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

export function cleanTranslations(value, fields) {
  const source = parseObject(value)
  if (!source) return null
  const translations = {}
  for (const language of LANGUAGES) {
    const localized = parseObject(source[language])
    if (!localized) return null
    translations[language] = {}
    for (const [key, options] of Object.entries(fields)) {
      if (options.type === 'list') {
        if (localized[key] !== undefined && !Array.isArray(localized[key])) return null
        const raw = localized[key] || []
        if (raw.length > (options.maxItems ?? 30)) return null
        const list = []
        for (const item of raw) {
          const cleaned = options.cleanItem ? options.cleanItem(item) : typeof item === 'string' ? item.trim() : null
          if (cleaned == null || (options.paired && !cleaned)) return null
          if (!options.cleanItem && cleaned.length > (options.maxLength ?? 500)) return null
          if (cleaned) list.push(cleaned)
        }
        translations[language][key] = list
        if (options.required && !list.length) return null
        continue
      }
      if (localized[key] !== undefined && typeof localized[key] !== 'string') return null
      const text = (localized[key] ?? '').trim()
      if (text.length > (options.maxLength ?? 2000)) return null
      if (options.required && !text) return null
      translations[language][key] = text
    }
  }
  for (const [key, options] of Object.entries(fields)) {
    if (options.paired && translations.en[key].length !== translations.ta[key].length) return null
    if (options.type !== 'list' && Boolean(translations.en[key]) !== Boolean(translations.ta[key])) return null
    if (options.type === 'list' && Boolean(translations.en[key].length) !== Boolean(translations.ta[key].length)) return null
  }
  return translations
}

export function legacyValue(translations, key, fallback = '') {
  return translations?.en?.[key] || translations?.ta?.[key] || fallback
}

