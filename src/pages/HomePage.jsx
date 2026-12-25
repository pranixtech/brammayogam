import { ClassBanner } from '../components/common/ClassBanner'
import { ChaptersSection } from '../sections/ChaptersSection'
import { SHOW_CONTRIBUTIONS } from '../data/siteContent'
import { ContributionSection } from '../sections/ContributionSection'
import { FoundationPrinciplesSection } from '../sections/FoundationPrinciplesSection'
import { HeroSection } from '../sections/HeroSection'
import { GuruInterviewsSection } from '../sections/GuruInterviewsSection'
import { SpiritualImageSection } from '../sections/SpiritualImageSection'
import { HomeVideosSection } from '../sections/HomeVideosSection'
import { ImageSliderSection } from '../sections/ImageSliderSection'
import { JourneySection } from '../sections/JourneySection'
import { PlacesTicker } from '../sections/PlacesTicker'
import { PurposeSection } from '../sections/PurposeSection'
import { QuotesSection } from '../sections/QuotesSection'
import { TeachingsSection } from '../sections/TeachingsSection'
import { UpcomingActivitiesSection } from '../sections/UpcomingActivitiesSection'
import { UpcomingClassesSliderSection } from '../sections/UpcomingClassesSliderSection'
import { YogiEncounterSection } from '../sections/YogiEncounterSection'

export function HomePage({ hash, featured }) {
  // A menu link can open the home page directly at one of its sections.
  const bannerAt = (anchor) => (hash || '#home') === anchor && <ClassBanner featured={featured} />
  return (
    <>
      {bannerAt('#home')}
      <HeroSection />
      <FoundationPrinciplesSection />
      <UpcomingClassesSliderSection />
      {bannerAt('#journey')}
      <JourneySection />
      <UpcomingActivitiesSection />
      <HomeVideosSection />
      {SHOW_CONTRIBUTIONS && (
        <>
          {bannerAt('#contribution')}
          <ContributionSection />
        </>
      )}
      <YogiEncounterSection />
      <PlacesTicker />
      <ImageSliderSection />
      <GuruInterviewsSection />
      <SpiritualImageSection />
      {bannerAt('#quotes')}
      <QuotesSection />
      <ChaptersSection />
      {bannerAt('#teachings')}
      <TeachingsSection />
      {bannerAt('#purpose')}
      <PurposeSection />
    </>
  )
}
