import { useEffect, useState } from 'react'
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
          if (error.name !== 'AbortError') setSpiritualImage({ image: '/aadhi-nathar.jpeg' })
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
      <figure>
        <img src={spiritualImage.image} alt="Aadhi Nathar" loading="lazy" />
      </figure>
    </section>
  )
}
