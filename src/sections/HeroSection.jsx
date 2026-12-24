import meditationImage from '../assets/meditation-home.jpeg'
import { useEffect, useState } from 'react'
import { SocialLinks } from '../components/common/SocialLinks'
import { WhatsAppCommunityLink } from '../components/common/WhatsAppButton'
import { useLanguage } from '../i18n/useLanguage'
import { getHeroImages, subscribeToHeroImages } from '../services/heroImagesApi'

const DEFAULT_HERO_IMAGES = [{ id: 'default', image: meditationImage }]

export function HeroSection() {
  const { t } = useLanguage()
  const [heroImages, setHeroImages] = useState(DEFAULT_HERO_IMAGES)
  const [activeIndex, setActiveIndex] = useState(0)

  useEffect(() => {
    let controller
    const loadImages = () => {
      controller?.abort()
      controller = new AbortController()
      getHeroImages(controller.signal)
        .then((payload) => {
          setHeroImages(payload.heroImages.length ? payload.heroImages : DEFAULT_HERO_IMAGES)
          setActiveIndex(0)
        })
        .catch((error) => {
          if (error.name !== 'AbortError') {
            setHeroImages(DEFAULT_HERO_IMAGES)
            setActiveIndex(0)
          }
        })
    }
    loadImages()
    const unsubscribe = subscribeToHeroImages(loadImages)
    return () => {
      controller?.abort()
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    if (heroImages.length < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined
    const interval = window.setInterval(() => {
      setActiveIndex((current) => (current + 1) % heroImages.length)
    }, 5000)
    return () => window.clearInterval(interval)
  }, [heroImages.length])

  return (
    <section className="meditation-hero" id="home">
      <figure
        className={`meditation-hero__portrait${heroImages.length > 1 ? ' is-carousel' : ''}`}
        data-default={heroImages === DEFAULT_HERO_IMAGES || undefined}
      >
        {heroImages.map((heroImage, index) => (
          <img
            className={`meditation-hero__image${index === activeIndex ? ' is-active' : ''}`}
            src={heroImage.image}
            alt={index === activeIndex ? t('hero.imageAlt') : ''}
            aria-hidden={index !== activeIndex}
            key={heroImage.id}
          />
        ))}
        {heroImages.length > 1 && (
          <div className="meditation-hero__dots" aria-label="Hero slides">
            {heroImages.map((heroImage, index) => (
              <button
                type="button"
                className={index === activeIndex ? 'is-active' : ''}
                aria-label={`Show slide ${index + 1}`}
                aria-current={index === activeIndex ? 'true' : undefined}
                onClick={() => setActiveIndex(index)}
                key={heroImage.id}
              />
            ))}
          </div>
        )}
      </figure>

      <article className="meditation-letter" aria-label={t('hero.reflection')}>
        <blockquote>
          {t('hero.quote')}
        </blockquote>
        <footer>{t('hero.author')}</footer>
        <div className="meditation-social-block">
          <SocialLinks />
          <WhatsAppCommunityLink />
        </div>
      </article>
    </section>
  )
}
