'use client';

import { useEffect } from 'react';
import { Footer } from '@/shared/components/Footer';
import { HomePage } from '@/features/home/ui/HomePage';
import { ComingSoonScreen } from '@/features/location/ui/ComingSoonScreen';
import { useLocationStore } from '@/lib/store/locationStore';
import { useSiteLayout } from '@/lib/hooks/useSiteLayout';
import Loading from '@/app/loading';

export default function Home() {
  const { isLoading: isBrandingLoading } = useSiteLayout();
  const {
    isServiceable,
    availabilityStatus,
    selectedDistrict,
    selectedLocality,
    selectedPostalCode,
    selectedLatitude,
    detectedCoordinates,
    isCheckingServiceability,
    isDetectingLocation,
    isLocationHydrated,
    setAddressSelectorOpen,
    initLocationFromStorage,
  } = useLocationStore();

  useEffect(() => {
    initLocationFromStorage();
  }, [initLocationFromStorage]);

  if (isBrandingLoading) {
    return <Loading />;
  }

  const hasResolvedLocation = Boolean(
    selectedDistrict || selectedLocality || selectedPostalCode || detectedCoordinates || selectedLatitude !== undefined
  );
  const showComingSoon =
    hasResolvedLocation &&
    !isServiceable &&
    !isCheckingServiceability &&
    !isDetectingLocation &&
    (availabilityStatus === 'COMING_SOON' || availabilityStatus === 'DISABLED' || availabilityStatus === 'UNCONFIGURED');

  const needsLocationVerification =
    isLocationHydrated &&
    !isCheckingServiceability &&
    !isDetectingLocation &&
    (availabilityStatus === 'LOCATION_REQUIRED' ||
      availabilityStatus === 'LOCATION_UNAVAILABLE' ||
      availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' ||
      availabilityStatus === 'ADDRESS_RESOLUTION_FAILED' ||
      availabilityStatus === 'SERVICEABILITY_CHECK_FAILED');

  return (
    <main className="bg-zinc-950/20 min-h-[calc(100dvh-64px)] flex flex-col justify-between animate-fade-in">
      <div className="flex-1">
        {needsLocationVerification && (
          <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-2.5 text-center">
            <p className="text-xs sm:text-sm text-amber-200 inline-flex items-center gap-3 flex-wrap justify-center">
              <span>
                {availabilityStatus === 'SERVICEABILITY_CHECK_FAILED'
                  ? 'We could not verify delivery coverage for your location due to a temporary network/service error. Please retry.'
                  : availabilityStatus === 'LOCATION_UNAVAILABLE'
                  ? 'Your device GPS location is unavailable. Please retry or select your location manually.'
                  : availabilityStatus === 'ADDRESS_RESOLUTION_FAILED'
                  ? 'Your coordinates were captured, but address lookup failed. Please confirm or enter your address details.'
                  : availabilityStatus === 'LOCATION_VERIFICATION_REQUIRED'
                  ? 'GPS accuracy is coarse or near a zone boundary. Please confirm your exact location on the map.'
                  : 'Select your delivery location to see accurate store availability in your neighborhood.'}
              </span>
              <button
                type="button"
                onClick={() => setAddressSelectorOpen(true)}
                className="px-3 py-1 rounded-full bg-amber-400 text-zinc-950 text-xs font-semibold hover:bg-amber-300 transition-colors cursor-pointer"
              >
                Select Location
              </button>
            </p>
          </div>
        )}
        {showComingSoon ? <ComingSoonScreen /> : <HomePage />}
      </div>
      <Footer />
    </main>
  );
}
