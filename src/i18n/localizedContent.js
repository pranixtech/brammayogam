export function localizedValue(item, key, language = 'en') {
  const primary = item?.translations?.[language]?.[key]
  const alternate = item?.translations?.[language === 'ta' ? 'en' : 'ta']?.[key]
  if ([primary, alternate, item?.[key]].some(Array.isArray)) {
    return [primary, alternate, item?.[key]].find((value) => Array.isArray(value) && value.length) || []
  }
  return String(primary ?? '').trim() || String(alternate ?? '').trim() || item?.[key] || ''
}

export function editableValue(item, key, language) {
  const translated = item?.translations?.[language]?.[key]
  if (translated !== undefined) return translated
  const legacy = item?.[key] ?? ''
  const isTamil = /[\u0B80-\u0BFF]/.test(Array.isArray(legacy) ? legacy.join(' ') : legacy)
  return (language === 'ta') === isTamil ? legacy : (Array.isArray(legacy) ? [] : '')
}

export function localizedItem(item, language, keys) {
  return Object.fromEntries(keys.map((key) => [key, localizedValue(item, key, language)]))
}

