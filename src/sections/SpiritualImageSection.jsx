import { useEffect, useState } from 'react'
import { DEFAULT_AADHI_NATHAR_DESCRIPTION } from '../data/spiritualImage'
import { getSpiritualImage, subscribeToSpiritualImage } from '../services/spiritualImageApi'

export function SpiritualImageSection() {
  const [spiritualImage, setSpiritualImage] = useState(null)

  useEffect(() => {
    let controller
    const loadImage = () => {
      controller?.abort()
      controller = new AbortController()
      getSpiritualImage(controller.signal)
        .then((payload) => setSpiritualImage(payload.spiritualImage))
        .catch((error) => {
          if (error.name !== 'AbortError') setSpiritualImage({ image: '/aadhi-nathar.jpeg', description: DEFAULT_AADHI_NATHAR_DESCRIPTION })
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
        <article className="spiritual-image-section__content" lang="ta">
          <p className="section-kicker">ஆதியான குரு</p>
          <h2>ஆதி நாதர் <span>(Aadhi Nathar)</span></h2>
          <p>{spiritualImage.description || DEFAULT_AADHI_NATHAR_DESCRIPTION}</p>
        </article>
      </div>
    </section>
  )
}
