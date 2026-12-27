import { spiritualHeading } from '../utils/spiritualHeading'
import { useEffect, useRef, useState } from 'react'
import { DEFAULT_AADHI_NATHAR_DESCRIPTION, DEFAULT_AADHI_NATHAR_DESCRIPTION_EN } from '../data/spiritualImage'
import { localizedValue } from '../i18n/localizedContent'
import { useLanguage } from '../i18n/useLanguage'
import { getSpiritualImage, subscribeToSpiritualImage } from '../services/spiritualImageApi'

const original = {
  id: 1, image: '/aadhi-nathar.jpeg',
  translations: { en: { description: DEFAULT_AADHI_NATHAR_DESCRIPTION_EN }, ta: { description: DEFAULT_AADHI_NATHAR_DESCRIPTION } },
}

export function SpiritualImageSection() {
  const [slides, setSlides] = useState([])
  useEffect(() => {
    let controller
    const load = () => {
      controller?.abort()
      controller = new AbortController()
      getSpiritualImage(controller.signal)
        .then(data => setSlides(data.slides?.length ? data.slides : [data.spiritualImage || original]))
        .catch(error => {
          if (error.name !== 'AbortError') setSlides(current => current.length ? current : [original])
        })
    }
    load()
    const unsubscribe = subscribeToSpiritualImage(load)
    const refresh = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      controller.abort()
      unsubscribe()
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return slides.length ? <SlideShow key={slides.map(item => item.id).join('-')} slides={slides} /> : null
}

function SlideShow({ slides }) {
  const { language } = useLanguage()
  const tamil = language === 'ta'
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const [visible, setVisible] = useState(() => !('IntersectionObserver' in window))
  const section = useRef(null)
  const touch = useRef(null)
  const slide = slides[index]
  const heading = spiritualHeading(slide)
  const label = heading?.[language] || (tamil ? 'ஆன்மீகப் படம்' : 'Spiritual image')
  const count = slides.length

  useEffect(() => {
    if (count < 2 || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting))
    observer.observe(section.current)
    return () => observer.disconnect()
  }, [count])

  useEffect(() => {
    if (!visible || count < 2) return
    // Warm the next image while the current description is on screen.
    const next = new Image()
    next.src = slides[(index + 1) % count].image
  }, [count, visible, slides, index])

  useEffect(() => {
    if (!visible || paused || count < 2) return
    const timer = setTimeout(() => setIndex((index + 1) % count), 2000)
    return () => clearTimeout(timer)
  }, [count, visible, paused, index])

  function move(step) {
    setIndex(i => (i + step + count) % count)
  }

  function swipe(event) {
    const start = touch.current
    touch.current = null
    if (!start || count < 2) return
    const end = event.changedTouches[0]
    const dx = end.clientX - start.clientX
    if (Math.abs(dx) > Math.max(45, Math.abs(end.clientY - start.clientY))) move(dx < 0 ? 1 : -1)
  }

  return (
    <section ref={section} className="spiritual-image-section section-padding" aria-label={label}>
      {count > 1 && <div className="spiritual-controls">
        <button type="button" onClick={() => move(-1)} aria-label={tamil ? 'முந்தைய படம்' : 'Previous slide'}>‹</button>
        <span>{index + 1} / {count}</span>
        <button type="button" onClick={() => move(1)} aria-label={tamil ? 'அடுத்த படம்' : 'Next slide'}>›</button>
        <button type="button" onClick={() => setPaused(value => !value)}
          aria-label={paused ? (tamil ? 'தொடரவும்' : 'Play slides') : (tamil ? 'இடைநிறுத்து' : 'Pause slides')}>
          {paused ? '▶' : 'Ⅱ'}
        </button>
      </div>}
      <div className="spiritual-track" aria-live={paused ? 'polite' : 'off'}
        onTouchStart={event => { touch.current = event.touches.length === 1 ? event.touches[0] : null }}
        onTouchEnd={swipe}>
        <div className="spiritual-image-section__inner" key={slide.id}>
          <figure><img src={slide.image} alt={label} loading="lazy" /></figure>
          <article className="spiritual-image-section__content" lang={language}>
            {heading?.kicker && <p className="section-kicker">{heading.kicker[language]}</p>}
            {heading && <h2>{label} <span>({heading[tamil ? 'en' : 'ta']})</span></h2>}
            <p>{localizedValue(slide, 'description', language) || original.translations[language].description}</p>
          </article>
        </div>
      </div>
    </section>
  )
}
