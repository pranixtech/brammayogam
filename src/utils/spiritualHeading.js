const mother = {
  en: 'Sri Aadhi Ammai', ta: 'ஸ்ரீ ஆதி அம்மை',
  kicker: { en: 'The Primordial Divine Mother', ta: 'ஆதித் தெய்வ அன்னை' },
}
const guru = {
  en: 'Aadhi Nathar', ta: 'ஆதி நாதர்',
  kicker: { en: 'The primordial Guru', ta: 'ஆதியான குரு' },
}

// Slides published before title fields were added have only a description.
export function spiritualHeading(slide) {
  const { en, ta } = slide.translations || {}
  const custom = en?.title && ta?.title
  const names = custom ? [en.title, ta.title] : [en?.description, ta?.description, slide.description]
  const beginsWith = pattern => names.some(text => pattern.test(text?.trim() || ''))
  let subject
  if (beginsWith(/^(?:(?:sri|shri)\s*)?aa?[dt]hi\s*ammai\b|^(?:ஸ்ரீ\s*)?ஆதி\s*அம்மை/i)) {
    subject = mother
  } else if (beginsWith(/^(?:(?:sri|shri)\s*)?aa?[dt]hi\s*naa?[dt]har?\b|^(?:ஸ்ரீ\s*)?ஆதி\s*நாதர்/i) || (!custom && slide.id === 1)) {
    subject = guru
  }
  return custom ? { en: en.title, ta: ta.title, kicker: subject?.kicker } : subject
}
