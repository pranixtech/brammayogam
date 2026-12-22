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

export function HomePage() {
  return (
    <>
      <HeroSection />
      <FoundationPrinciplesSection />
      <UpcomingClassesSliderSection />
      <JourneySection />
      <UpcomingActivitiesSection />
      <HomeVideosSection />
      {SHOW_CONTRIBUTIONS && <ContributionSection />}
      <YogiEncounterSection />
      <PlacesTicker />
      <ImageSliderSection />
      <GuruInterviewsSection />
      <SpiritualImageSection />
      <QuotesSection />
      <ChaptersSection />
      <TeachingsSection />
      <PurposeSection />
    </>
  )
}
