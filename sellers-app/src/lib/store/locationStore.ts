import { create } from 'zustand';
import { acquireBestGeolocationFix, type LocationConfidenceLevel } from '../googleMaps';

export type AvailabilityStatus =
  | 'AVAILABLE'
  | 'DISABLED'
  | 'UNCONFIGURED'
  | 'COMING_SOON'
  | 'LOCATION_REQUIRED'
  | 'LOCATION_UNAVAILABLE'
  | 'LOCATION_VERIFICATION_REQUIRED'
  | 'ADDRESS_RESOLUTION_FAILED'
  | 'SERVICEABILITY_CHECK_FAILED';

export interface ServiceabilityDetails {
  isServiceable?: boolean;
  serviceable?: boolean;
  status?: string;
  availabilityStatus?: AvailabilityStatus;
  detailStatus?: string;
  reason?: string;
  expectedLaunchDate?: string | null;
  comingSoonMessage?: string | null;
  launchAnnouncement?: string | null;
  bannerUrl?: string | null;
  allowSellerRegistration?: boolean;
  allowShopCreation?: boolean;
  sellerNoticeMessage?: string | null;
  state?: string;
  district?: string;
  city?: string;
  town?: string;
  serviceArea?: string;
  locality?: string;
  postalCode?: string;
  pincode?: string;
  districtId?: string;
  townId?: string;
  serviceAreaId?: string;
  matchedServiceArea?: { id: string; name: string; locality?: string | null } | null;
  resolvedAddress?: { formattedAddress?: string; locality?: string; district?: string; state?: string; pincode?: string } | null;
  configurationVersion?: number;
  message?: string;
}

function normalizeSellerStatus(status: unknown, serviceable: boolean): AvailabilityStatus {
  const upper = String(status || '').toUpperCase();
  if (
    upper === 'AVAILABLE' ||
    upper === 'DISABLED' ||
    upper === 'UNCONFIGURED' ||
    upper === 'COMING_SOON' ||
    upper === 'LOCATION_REQUIRED' ||
    upper === 'LOCATION_UNAVAILABLE' ||
    upper === 'LOCATION_VERIFICATION_REQUIRED' ||
    upper === 'ADDRESS_RESOLUTION_FAILED' ||
    upper === 'SERVICEABILITY_CHECK_FAILED'
  ) {
    return upper as AvailabilityStatus;
  }
  return serviceable ? 'AVAILABLE' : 'SERVICEABILITY_CHECK_FAILED';
}

export interface DetectedCoordinates {
  latitude: number;
  longitude: number;
}

export interface ResolvedLocation {
  state: string;
  district: string;
  city: string;
  town?: string;
  serviceArea?: string;
  postalCode?: string;
  formattedAddress?: string;
}

interface LocationState {
  comingSoonOpen: boolean;
  comingSoonState: string;
  comingSoonDistrict?: string;
  onChooseAnotherState?: () => void;
  onClose?: () => void;
  setComingSoon: (
    open: boolean,
    stateName?: string,
    districtName?: string,
    onChooseAnother?: () => void,
    onClose?: () => void
  ) => void;
  activeStates: string[];
  districtRequired: boolean;
  setActiveStatesData: (states: string[], districtRequired: boolean) => void;

  // 1. Actual detected coordinates
  detectedCoordinates: DetectedCoordinates | null;
  // 2. Reverse-geocoded actual location
  actualLocation: ResolvedLocation | null;
  // 3. User-confirmed location
  confirmedLocation: { state: string; district: string } | null;
  // 4. Selected operating / onboarding location
  selectedState: string;
  selectedDistrict: string;
  selectedTown: string;
  selectedLocality: string;
  selectedPostalCode: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  selectedPlaceId?: string;
  accuracyMeters: number | null;
  locationConfidence: LocationConfidenceLevel | null;
  locationSource: string | null;
  locationUpdatedAt: string | null;
  locationError: string | null;
  configurationVersion: number | null;
  formattedAddress?: string;
  isManualSelection: boolean;

  // 5. Serviceability & availability
  isServiceable: boolean;
  availabilityStatus: AvailabilityStatus;
  isCheckingServiceability: boolean;
  isDetectingLocation: boolean;
  locationPermissionDenied: boolean;
  serviceabilityDetails: ServiceabilityDetails | null;

  // Actions
  setLocation: (
    state: string,
    district: string,
    isManual?: boolean,
    extra?: { city?: string; town?: string; serviceArea?: string; locality?: string; postalCode?: string; latitude?: number; longitude?: number; formattedAddress?: string; placeId?: string }
  ) => Promise<boolean>;
  checkLocationServiceability: (state?: string, district?: string) => Promise<boolean>;
  revalidateIfConfigStale: (force?: boolean) => Promise<void>;
  detectLocation: (force?: boolean) => Promise<void>;
  initLocationFromStorage: () => Promise<void>;
}

const STORAGE_KEY = 'atlasbasket_seller_location';
const DENIED_KEY = 'atlasbasket_seller_location_denied';

export const useLocationStore = create<LocationState>((set, get) => ({
  comingSoonOpen: false,
  comingSoonState: '',
  comingSoonDistrict: '',
  setComingSoon: (open, stateName = '', districtName = '', onChooseAnother, onClose) => 
    set({ 
      comingSoonOpen: open, 
      comingSoonState: stateName, 
      comingSoonDistrict: districtName,
      onChooseAnotherState: onChooseAnother, 
      onClose: onClose 
    }),
  activeStates: [],
  districtRequired: true,
  setActiveStatesData: (states, districtRequired) => set({ activeStates: states, districtRequired }),

  // Initial location values - Unset by default; never silently fallback to Mysuru
  detectedCoordinates: null,
  actualLocation: null,
  confirmedLocation: null,
  selectedState: '',
  selectedDistrict: '',
  selectedTown: '',
  selectedLocality: '',
  selectedPostalCode: '',
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  selectedPlaceId: undefined,
  accuracyMeters: null,
  locationConfidence: null,
  locationSource: null,
  locationUpdatedAt: null,
  locationError: null,
  configurationVersion: null,
  formattedAddress: undefined,
  isManualSelection: false,

  // Serviceability state
  isServiceable: false,
  availabilityStatus: 'LOCATION_REQUIRED',
  isCheckingServiceability: false,
  isDetectingLocation: false,
  locationPermissionDenied: false,
  serviceabilityDetails: null,

  checkLocationServiceability: async (targetState?: string, targetDistrict?: string): Promise<boolean> => {
    const cur = get();
    const state = targetState ?? cur.selectedState;
    const district = targetDistrict ?? cur.selectedDistrict;
    const town = cur.selectedTown;
    const locality = cur.selectedLocality;
    const postalCode = cur.selectedPostalCode;
    // Never fall back to stale detectedCoordinates when manual district/address was chosen
    const lat = cur.selectedLatitude;
    const lng = cur.selectedLongitude;

    if (!state && !district && !town && !locality && !postalCode && (lat === undefined || lng === undefined)) {
      set({ isServiceable: false, serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true, locationError: null });
    try {
      const params = new URLSearchParams();
      if (state) params.set('state', state);
      if (district) params.set('district', district);
      if (town) params.set('town', town);
      if (locality) params.set('locality', locality);
      if (postalCode) params.set('postalCode', postalCode);
      if (lat !== undefined && lng !== undefined) {
        params.set('lat', String(lat));
        params.set('lng', String(lng));
      }
      if (cur.accuracyMeters !== null && cur.accuracyMeters !== undefined) {
        params.set('accuracyMeters', String(cur.accuracyMeters));
      }
      if (cur.locationSource) {
        params.set('locationSource', cur.locationSource);
      }
      params.set('userRole', 'SELLER');
      params.set('role', 'SELLER');
      params.set('source', 'SELLER_WEB');
      if (cur.selectedPlaceId) params.set('placeId', cur.selectedPlaceId);
      if (cur.formattedAddress) params.set('formattedAddress', cur.formattedAddress);

      const res = await fetch(`/api/serviceability/check?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const serviceable = Boolean(data.serviceable ?? data.isServiceable);
        const nextStatus = normalizeSellerStatus(data.status, serviceable);
        const nextState = data.state || state || '';
        const nextDistrict = data.district || district || '';
        const nextTown = data.town || town || '';
        const nextLocality = data.locality || data.matchedServiceArea?.locality || data.serviceArea || locality || '';
        const nextPostal = data.postalCode || data.pincode || postalCode || '';
        const nextVersion = data.configurationVersion ?? get().configurationVersion;
        set({
          isServiceable: serviceable,
          availabilityStatus: nextStatus,
          configurationVersion: nextVersion,
          serviceabilityDetails: data,
          selectedState: nextState,
          selectedDistrict: nextDistrict,
          selectedTown: nextTown,
          selectedLocality: nextLocality,
          selectedPostalCode: nextPostal,
          isCheckingServiceability: false,
        });
        if (typeof window !== 'undefined' && (nextDistrict || nextLocality || nextPostal || (lat !== undefined && lng !== undefined))) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
              state: nextState,
              district: nextDistrict,
              town: nextTown,
              locality: nextLocality,
              postalCode: nextPostal,
              latitude: lat,
              longitude: lng,
              accuracyMeters: cur.accuracyMeters,
              locationConfidence: cur.locationConfidence,
              locationSource: cur.locationSource,
              locationUpdatedAt: cur.locationUpdatedAt,
              placeId: cur.selectedPlaceId,
              formattedAddress: data.resolvedAddress?.formattedAddress || cur.formattedAddress,
              isManual: cur.isManualSelection,
              configurationVersion: nextVersion,
            }));
          } catch {}
        }
        return serviceable;
      }
      set({
        isCheckingServiceability: false,
        availabilityStatus: 'SERVICEABILITY_CHECK_FAILED',
        locationError: 'Unable to verify seller serviceability right now. Please retry.',
      });
      return false;
    } catch (err) {
      console.warn('Error checking seller location serviceability:', err);
      set({
        isCheckingServiceability: false,
        availabilityStatus: 'SERVICEABILITY_CHECK_FAILED',
        locationError: 'Unable to reach location service. Please check your connection.',
      });
      return false;
    }
  },

  revalidateIfConfigStale: async (force = false) => {
    const cur = get();
    if (!cur.selectedDistrict && !cur.selectedPostalCode && cur.selectedLatitude === undefined) return;
    if (force) {
      await cur.checkLocationServiceability();
      return;
    }
    try {
      const res = await fetch('/api/locations/version', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const latestVersion = Number(data?.version ?? data?.configurationVersion);
        if (latestVersion && cur.configurationVersion !== latestVersion) {
          await get().checkLocationServiceability();
        }
      }
    } catch {}
  },

  setLocation: async (state, district, isManual = true, extra): Promise<boolean> => {
    const sanitizedDistrict = district || extra?.city || '';
    const sanitizedState = state || '';
    const sanitizedTown = extra?.town || '';
    const sanitizedLocality = extra?.serviceArea || extra?.locality || '';
    const sanitizedPostalCode = extra?.postalCode || '';
    const sanitizedLat = extra?.latitude;
    const sanitizedLng = extra?.longitude;

    set({ 
      selectedState: sanitizedState, 
      selectedDistrict: sanitizedDistrict,
      selectedTown: sanitizedTown,
      selectedLocality: sanitizedLocality,
      selectedPostalCode: sanitizedPostalCode,
      selectedLatitude: sanitizedLat,
      selectedLongitude: sanitizedLng,
      selectedPlaceId: extra?.placeId,
      formattedAddress: extra?.formattedAddress,
      confirmedLocation: sanitizedState && sanitizedDistrict ? { state: sanitizedState, district: sanitizedDistrict } : null,
      isManualSelection: isManual,
      isCheckingServiceability: true,
    });

    let serviceable = false;
    let details: ServiceabilityDetails | null = null;
    let checkOk = false;

    try {
      if (sanitizedState || sanitizedDistrict || sanitizedLocality || sanitizedPostalCode || sanitizedLat !== undefined) {
        const params = new URLSearchParams();
        if (sanitizedState) params.set('state', sanitizedState);
        if (sanitizedDistrict) params.set('district', sanitizedDistrict);
        if (extra?.city) params.set('city', extra.city);
        if (sanitizedTown) params.set('town', sanitizedTown);
        if (sanitizedLocality) params.set('locality', sanitizedLocality);
        if (sanitizedPostalCode) params.set('postalCode', sanitizedPostalCode);
        if (extra?.placeId) params.set('placeId', extra.placeId);
        if (extra?.formattedAddress) params.set('formattedAddress', extra.formattedAddress);
        if (sanitizedLat !== undefined && sanitizedLng !== undefined) {
          params.set('lat', String(sanitizedLat));
          params.set('lng', String(sanitizedLng));
        }
        params.set('userRole', 'SELLER');
        params.set('role', 'SELLER');
        params.set('source', 'SELLER_WEB');

        const res = await fetch(`/api/serviceability/check?${params.toString()}`, { cache: 'no-store' });
        if (res.ok) {
          details = await res.json();
          serviceable = Boolean(details?.serviceable ?? details?.isServiceable);
          checkOk = true;
        }
      }
    } catch (err) {
      console.warn('Failed to verify seller serviceability during setLocation:', err);
    }

    const finalState = details?.state || sanitizedState;
    const finalDistrict = details?.district || sanitizedDistrict;
    const finalTown = details?.town || sanitizedTown;
    const finalLocality = details?.locality || details?.matchedServiceArea?.locality || details?.serviceArea || sanitizedLocality;
    const finalPostalCode = details?.postalCode || details?.pincode || sanitizedPostalCode;

    set({
      isServiceable: serviceable,
      availabilityStatus: checkOk ? normalizeSellerStatus(details?.status, serviceable) : 'LOCATION_VERIFICATION_REQUIRED',
      configurationVersion: details?.configurationVersion ?? get().configurationVersion,
      serviceabilityDetails: details,
      selectedState: finalState,
      selectedDistrict: finalDistrict,
      selectedTown: finalTown,
      selectedLocality: finalLocality,
      selectedPostalCode: finalPostalCode,
      locationSource: extra?.placeId ? 'GOOGLE_PLACES' : sanitizedLat !== undefined ? 'MAP_PIN_SELECTED' : 'MANUALLY_ENTERED',
      locationUpdatedAt: new Date().toISOString(),
      locationError: checkOk ? null : 'Unable to verify seller serviceability. Please retry.',
      formattedAddress: details?.resolvedAddress?.formattedAddress || extra?.formattedAddress,
      isCheckingServiceability: false,
    });

    if (typeof window !== 'undefined' && (finalDistrict || finalPostalCode || sanitizedLat !== undefined)) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          state: finalState,
          district: finalDistrict,
          town: finalTown,
          locality: finalLocality,
          postalCode: finalPostalCode,
          latitude: sanitizedLat,
          longitude: sanitizedLng,
          locationSource: extra?.placeId ? 'GOOGLE_PLACES' : sanitizedLat !== undefined ? 'MAP_PIN_SELECTED' : 'MANUALLY_ENTERED',
          locationUpdatedAt: new Date().toISOString(),
          formattedAddress: extra?.formattedAddress,
          isManual,
          configurationVersion: details?.configurationVersion ?? get().configurationVersion,
        }));
      } catch {}
    }

    return serviceable;
  },

  detectLocation: async (force = false) => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      if (get().selectedState && get().selectedDistrict) {
        await get().checkLocationServiceability();
      }
      return;
    }

    const currentIsManual = get().isManualSelection;
    if (currentIsManual && !force && get().selectedDistrict) {
      await get().checkLocationServiceability();
      return;
    }

    if (force) {
      try { localStorage.removeItem(DENIED_KEY); } catch {}
    }

    set({ isDetectingLocation: true, locationError: null });

    const gps = await acquireBestGeolocationFix({ timeoutMs: 12000, settleWindowMs: 3500, targetAccuracyMeters: 25 });
    if (!gps.ok) {
      if (gps.code === 'PERMISSION_DENIED') {
        try { localStorage.setItem(DENIED_KEY, 'true'); } catch {}
      }
      set({
        locationPermissionDenied: gps.code === 'PERMISSION_DENIED',
        locationError: gps.message,
        isDetectingLocation: false,
      });
      return;
    }

    const { latitude, longitude, accuracyMeters, confidence, timestamp } = gps;
    const coords: DetectedCoordinates = { latitude, longitude };
    const timestampIso = new Date(timestamp).toISOString();

    try {
      const res = await fetch('/api/locations/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude,
          longitude,
          accuracyMeters,
          locationSource: 'DEVICE_GPS',
          timestamp: timestampIso,
          role: 'SELLER',
          userRole: 'SELLER',
          source: 'SELLER_WEB',
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const resolved = data.resolvedLocation || data.place;
        const serviceability = data.serviceability;

        if (resolved || serviceability?.district || serviceability?.matchedServiceArea) {
          const district = serviceability?.district || resolved?.district || resolved?.city || '';
          const state = serviceability?.state || resolved?.state || '';
          const locality =
            serviceability?.locality ||
            serviceability?.matchedServiceArea?.name ||
            resolved?.locality ||
            resolved?.serviceArea ||
            resolved?.area ||
            '';
          const postalCode = serviceability?.postalCode || resolved?.postalCode || resolved?.pincode || '';
          const isServiceable = serviceability ? Boolean(serviceability.serviceable ?? serviceability.isServiceable) : false;

          set({
            detectedCoordinates: coords,
            selectedLatitude: latitude,
            selectedLongitude: longitude,
            accuracyMeters,
            locationConfidence: confidence,
            locationSource: 'DEVICE_GPS',
            locationUpdatedAt: timestampIso,
            locationError: null,
            selectedPlaceId: resolved?.placeId,
            actualLocation: {
              state,
              district,
              city: resolved?.city || district,
              town: serviceability?.town || resolved?.town,
              serviceArea: serviceability?.serviceArea || resolved?.serviceArea || locality,
              postalCode,
              formattedAddress: resolved?.formattedAddress,
            },
            selectedState: state,
            selectedDistrict: district,
            selectedTown: serviceability?.town || resolved?.town || '',
            selectedLocality: locality,
            selectedPostalCode: postalCode,
            formattedAddress: resolved?.formattedAddress,
            isServiceable,
            availabilityStatus: normalizeSellerStatus(serviceability?.status, isServiceable),
            configurationVersion: serviceability?.configurationVersion ?? get().configurationVersion,
            serviceabilityDetails: serviceability || null,
            isDetectingLocation: false,
            isManualSelection: false,
            locationPermissionDenied: false,
          });

          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
              state,
              district,
              town: serviceability?.town || resolved?.town || '',
              locality,
              postalCode,
              latitude,
              longitude,
              accuracyMeters,
              locationConfidence: confidence,
              locationSource: 'DEVICE_GPS',
              locationUpdatedAt: timestampIso,
              placeId: resolved?.placeId,
              formattedAddress: resolved?.formattedAddress,
              isManual: false,
              configurationVersion: serviceability?.configurationVersion ?? null,
            }));
          } catch {}
          return;
        }
      }
    } catch (err) {
      console.warn('Seller coordinates resolution failed:', err);
    }

    set({
      isDetectingLocation: false,
      isServiceable: false,
      availabilityStatus: 'LOCATION_VERIFICATION_REQUIRED',
      locationError: 'Coordinates detected, but serviceability check failed. Please retry.',
    });
  },

  initLocationFromStorage: async () => {
    if (typeof window === 'undefined') return;

    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const isDenied = localStorage.getItem(DENIED_KEY) === 'true';

      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.district || parsed.postalCode || parsed.latitude !== undefined) {
          set({
            selectedState: parsed.state || '',
            selectedDistrict: parsed.district || '',
            selectedTown: parsed.town || '',
            selectedLocality: parsed.locality || '',
            selectedPostalCode: parsed.postalCode || '',
            selectedLatitude: parsed.latitude,
            selectedLongitude: parsed.longitude,
            formattedAddress: parsed.formattedAddress,
            isManualSelection: Boolean(parsed.isManual),
            configurationVersion: parsed.configurationVersion ?? null,
            locationPermissionDenied: isDenied,
          });

          await get().checkLocationServiceability(parsed.state, parsed.district);
          return;
        }
      }

      if (!isDenied) {
        await get().detectLocation(false);
      } else {
        set({
          locationPermissionDenied: true,
          isServiceable: false,
        });
      }
    } catch {
      // Storage error
    }
  },
}));
