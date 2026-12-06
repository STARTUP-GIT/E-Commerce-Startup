import { create } from 'zustand';

export interface ServiceabilityDetails {
  isServiceable?: boolean;
  serviceable?: boolean;
  status?: string;
  availabilityStatus?: string;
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
  districtId?: string;
  townId?: string;
  serviceAreaId?: string;
  configurationVersion?: number;
  message?: string;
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
  configurationVersion: number | null;
  formattedAddress?: string;
  isManualSelection: boolean;

  // 5. Serviceability & availability
  isServiceable: boolean;
  isCheckingServiceability: boolean;
  isDetectingLocation: boolean;
  locationPermissionDenied: boolean;
  serviceabilityDetails: ServiceabilityDetails | null;

  // Actions
  setLocation: (
    state: string,
    district: string,
    isManual?: boolean,
    extra?: { city?: string; town?: string; serviceArea?: string; locality?: string; postalCode?: string; latitude?: number; longitude?: number; formattedAddress?: string }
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
  configurationVersion: null,
  formattedAddress: undefined,
  isManualSelection: false,

  // Serviceability state
  isServiceable: false,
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
    const lat = cur.selectedLatitude ?? cur.detectedCoordinates?.latitude;
    const lng = cur.selectedLongitude ?? cur.detectedCoordinates?.longitude;

    if (!state && !district && !town && !locality && !postalCode && (lat === undefined || lng === undefined)) {
      set({ isServiceable: false, serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true });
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
      params.set('userRole', 'SELLER');
      params.set('role', 'SELLER');

      const res = await fetch(`/api/serviceability/check?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const serviceable = Boolean(data.serviceable ?? data.isServiceable);
        set({
          isServiceable: serviceable,
          configurationVersion: data.configurationVersion ?? get().configurationVersion,
          serviceabilityDetails: data,
          selectedTown: data.town || town || '',
          selectedLocality: data.locality || data.serviceArea || locality || '',
          selectedPostalCode: data.postalCode || postalCode || '',
          isCheckingServiceability: false,
        });
        return serviceable;
      }
    } catch (err) {
      console.warn('Error checking seller location serviceability:', err);
    }
    set({ isCheckingServiceability: false });
    return get().isServiceable;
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
      formattedAddress: extra?.formattedAddress || get().formattedAddress,
      confirmedLocation: sanitizedState && sanitizedDistrict ? { state: sanitizedState, district: sanitizedDistrict } : null,
      isManualSelection: isManual,
      isCheckingServiceability: true,
    });

    let serviceable = false;
    let details: ServiceabilityDetails | null = null;

    try {
      if (sanitizedState || sanitizedDistrict || sanitizedPostalCode || sanitizedLat !== undefined) {
        const params = new URLSearchParams();
        if (sanitizedState) params.set('state', sanitizedState);
        if (sanitizedDistrict) params.set('district', sanitizedDistrict);
        if (extra?.city) params.set('city', extra.city);
        if (sanitizedTown) params.set('town', sanitizedTown);
        if (sanitizedLocality) params.set('locality', sanitizedLocality);
        if (sanitizedPostalCode) params.set('postalCode', sanitizedPostalCode);
        if (sanitizedLat !== undefined && sanitizedLng !== undefined) {
          params.set('lat', String(sanitizedLat));
          params.set('lng', String(sanitizedLng));
        }
        params.set('userRole', 'SELLER');
        params.set('role', 'SELLER');

        const res = await fetch(`/api/serviceability/check?${params.toString()}`, { cache: 'no-store' });
        if (res.ok) {
          details = await res.json();
          serviceable = Boolean(details?.serviceable ?? details?.isServiceable);
        }
      }
    } catch (err) {
      console.warn('Failed to verify seller serviceability during setLocation:', err);
    }

    const finalState = details?.state || sanitizedState;
    const finalDistrict = details?.district || sanitizedDistrict;
    const finalTown = details?.town || sanitizedTown;
    const finalLocality = details?.locality || details?.serviceArea || sanitizedLocality;
    const finalPostalCode = details?.postalCode || sanitizedPostalCode;

    set({
      isServiceable: serviceable,
      configurationVersion: details?.configurationVersion ?? get().configurationVersion,
      serviceabilityDetails: details,
      selectedState: finalState,
      selectedDistrict: finalDistrict,
      selectedTown: finalTown,
      selectedLocality: finalLocality,
      selectedPostalCode: finalPostalCode,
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

    set({ isDetectingLocation: true });

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const coords: DetectedCoordinates = { latitude, longitude };

          const res = await fetch('/api/locations/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              latitude,
              longitude,
              userRole: 'SELLER',
            }),
          });

          if (res.ok) {
            const data = await res.json();
            const resolved = data.resolvedLocation;
            const serviceability = data.serviceability;

            if (resolved && (resolved.district || resolved.city || resolved.postalCode)) {
              const district = resolved.district || resolved.city || '';
              const state = resolved.state || '';
              const isServiceable = serviceability ? Boolean(serviceability.isServiceable) : false;

              set({
                detectedCoordinates: coords,
                selectedLatitude: latitude,
                selectedLongitude: longitude,
                actualLocation: {
                  state,
                  district,
                  city: resolved.city || district,
                  town: resolved.town || serviceability?.town,
                  serviceArea: resolved.serviceArea || resolved.area || serviceability?.serviceArea,
                  postalCode: resolved.postalCode || serviceability?.postalCode,
                  formattedAddress: resolved.formattedAddress,
                },
                selectedState: state,
                selectedDistrict: district,
                selectedTown: resolved.town || serviceability?.town || '',
                selectedLocality: resolved.serviceArea || resolved.area || serviceability?.locality || '',
                selectedPostalCode: resolved.postalCode || serviceability?.postalCode || '',
                formattedAddress: resolved.formattedAddress,
                isServiceable,
                configurationVersion: serviceability?.configurationVersion ?? get().configurationVersion,
                serviceabilityDetails: serviceability || null,
                isDetectingLocation: false,
                isManualSelection: false,
                locationPermissionDenied: false,
              });

              localStorage.setItem(STORAGE_KEY, JSON.stringify({
                state,
                district,
                town: resolved.town || serviceability?.town || '',
                locality: resolved.serviceArea || resolved.area || serviceability?.locality || '',
                postalCode: resolved.postalCode || serviceability?.postalCode || '',
                latitude,
                longitude,
                formattedAddress: resolved.formattedAddress,
                isManual: false,
                configurationVersion: serviceability?.configurationVersion ?? null,
              }));
              return;
            }
          }
        } catch (err) {
          console.warn('Seller coordinates resolution failed:', err);
        }

        // If resolution did not produce a valid location, do NOT substitute Mysuru
        set({
          isDetectingLocation: false,
          isServiceable: false,
        });
      },
      (error) => {
        console.warn('Seller geolocation denied or timed out:', error.message);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(DENIED_KEY, 'true');
          } catch {}
        }
        set({
          locationPermissionDenied: true,
          isDetectingLocation: false,
        });
      },
      { timeout: 8000, enableHighAccuracy: true }
    );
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
