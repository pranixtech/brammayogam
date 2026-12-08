import { useEffect, useState } from 'react'
import { DEFAULT_AADHI_NATHAR_DESCRIPTION, DEFAULT_AADHI_NATHAR_DESCRIPTION_EN } from '../data/spiritualImage'
import { localizedValue } from '../i18n/localizedContent'
import { useLanguage } from '../i18n/useLanguage'
import { getSpiritualImage, subscribeToSpiritualImage } from '../services/spiritualImageApi'

export function SpiritualImageSection() {
  const { language } = useLanguage()
  const [spiritualImage, setSpiritualImage] = useState(null)

  useEffect(() => {
    let controller
    const loadImage = () => {
      controller?.abort()
      controller = new AbortController()
      getSpiritualImage(controller.signal)
        .then((payload) => setSpiritualImage(payload.spiritualImage))
        .catch((error) => {
          if (error.name !== 'AbortError') setSpiritualImage({ image: '/aadhi-nathar.jpeg', translations: { en: { description: DEFAULT_AADHI_NATHAR_DESCRIPTION_EN }, ta: { description: DEFAULT_AADHI_NATHAR_DESCRIPTION } } })
        })
    }
    loadImage()
    const unsubscribe = subscribeToSpiritualImage(loadImage)
    return () => {
      controller?.abort()
      unsubscribe()
    }
  }, [])

  if (!spiritualImage?.image) return null
  return (
    <section className="spiritual-image-section section-padding" aria-label="Aadhi Nathar">
      <div className="spiritual-image-section__inner">
        <figure>
          <img src={spiritualImage.image} alt="Aadhi Nathar" loading="lazy" />
        </figure>
        <article className="spiritual-image-section__content" lang={language}>
          <p className="section-kicker">{language === 'ta' ? 'ஆதியான குரு' : 'The primordial Guru'}</p>
          <h2>{language === 'ta' ? 'ஆதி நாதர்' : 'Aadhi Nathar'} <span>{language === 'ta' ? '(Aadhi Nathar)' : '(ஆதி நாதர்)'}</span></h2>
          <p>{localizedValue(spiritualImage, 'description', language) || (language === 'ta' ? DEFAULT_AADHI_NATHAR_DESCRIPTION : DEFAULT_AADHI_NATHAR_DESCRIPTION_EN)}</p>
        </article>
      </div>
    </section>
  )
}
