import { create } from 'zustand';

export type AvailabilityStatus =
  | 'AVAILABLE'
  | 'DISABLED'
  | 'UNCONFIGURED'
  | 'COMING_SOON'
  | 'LOCATION_REQUIRED'
  | 'LOCATION_VERIFICATION_REQUIRED';

export interface ServiceabilityDetails {
  isServiceable?: boolean;
  serviceable?: boolean;
  status?: string;
  availabilityStatus?: AvailabilityStatus;
  detailStatus?: string;
  reason?: string;
  inheritedStatus?: string;
  expectedLaunchDate?: string | null;
  comingSoonMessage?: string | null;
  launchAnnouncement?: string | null;
  customerNotice?: string | null;
  sellerNotice?: string | null;
  bannerUrl?: string | null;
  allowBrowsing?: boolean;
  allowOrdering?: boolean;
  allowCustomerBrowsing?: boolean;
  allowCustomerOrdering?: boolean;
  deliveryEnabled?: boolean;
  noticeMessage?: string | null;
  state?: string;
  district?: string;
  city?: string;
  cityTown?: string;
  town?: string;
  serviceArea?: string;
  locality?: string;
  postalCode?: string;
  pincode?: string;
  districtId?: string;
  townId?: string;
  serviceAreaId?: string;
  localityId?: string | null;
  matchedServiceArea?: {
    id: string;
    name: string;
    slug?: string;
    locality?: string | null;
    geometryType?: string | null;
    priority?: number;
  } | null;
  resolvedAddress?: {
    formattedAddress?: string;
    road?: string;
    locality?: string;
    city?: string;
    town?: string;
    district?: string;
    state?: string;
    pincode?: string;
    placeId?: string;
  } | null;
  coordinates?: { lat: number; lng: number } | null;
  unknownRequestRecorded?: boolean;
  unknownRequestId?: string | null;
  configurationVersion?: number;
  message?: string;
}

export function normalizeAvailabilityStatus(status: unknown, serviceable: boolean): AvailabilityStatus {
  const upper = String(status || '').toUpperCase();
  if (
    upper === 'AVAILABLE' ||
    upper === 'DISABLED' ||
    upper === 'UNCONFIGURED' ||
    upper === 'COMING_SOON' ||
    upper === 'LOCATION_REQUIRED' ||
    upper === 'LOCATION_VERIFICATION_REQUIRED'
  ) {
    return upper as AvailabilityStatus;
  }
  return serviceable ? 'AVAILABLE' : 'UNCONFIGURED';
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
  districtId?: string;
  townId?: string;
  serviceAreaId?: string;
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
  // 4. Selected shopping/delivery location
  selectedAddressId: string | null;
  selectedDistrictId: string | null;
  selectedTownId: string | null;
  selectedServiceAreaId: string | null;
  selectedPlaceId?: string;
  selectedState: string;
  selectedDistrict: string;
  selectedTown: string;
  selectedLocality: string;
  selectedPostalCode: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  formattedAddress?: string;
  isManualSelection: boolean;
  isLocationHydrated: boolean;

  // 5. Location availability & serviceability status
  isServiceable: boolean;
  availabilityStatus: AvailabilityStatus;
  configurationVersion: number | null;
  isCheckingServiceability: boolean;
  isDetectingLocation: boolean;
  locationPermissionDenied: boolean;
  serviceabilityDetails: ServiceabilityDetails | null;
  
  // Request Modal
  requestModalOpen: boolean;
  setRequestModalOpen: (open: boolean) => void;
  
  addressSelectorOpen: boolean;
  setAddressSelectorOpen: (open: boolean) => void;
  
  // Actions
  setLocation: (
    addressId: string | null,
    state: string,
    district: string,
    isManual?: boolean,
    districtId?: string | null,
    townId?: string | null,
    serviceAreaId?: string | null,
    extra?: {
      city?: string;
      town?: string;
      serviceArea?: string;
      locality?: string;
      postalCode?: string;
      latitude?: number;
      longitude?: number;
      formattedAddress?: string;
      placeId?: string;
      source?: string;
    }
  ) => Promise<boolean>;
  checkLocationServiceability: (state?: string, district?: string, districtId?: string) => Promise<boolean>;
  revalidateIfConfigStale: (force?: boolean) => Promise<void>;
  detectLocation: (force?: boolean) => Promise<void>;
  initLocationFromStorage: () => Promise<void>;
}

const STORAGE_KEY = 'atlasbasket_customer_location';
const DENIED_KEY = 'atlasbasket_location_permission_denied';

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
  selectedAddressId: null,
  selectedDistrictId: null,
  selectedTownId: null,
  selectedServiceAreaId: null,
  selectedPlaceId: undefined,
  selectedState: '',
  selectedDistrict: '',
  selectedTown: '',
  selectedLocality: '',
  selectedPostalCode: '',
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  formattedAddress: undefined,
  isManualSelection: false,
  isLocationHydrated: false,
  
  // Serviceability state
  isServiceable: false,
  availabilityStatus: 'LOCATION_REQUIRED',
  configurationVersion: null,
  isCheckingServiceability: false,
  isDetectingLocation: false,
  locationPermissionDenied: false,
  serviceabilityDetails: null,
  
  requestModalOpen: false,
  setRequestModalOpen: (open) => set({ requestModalOpen: open }),
  
  addressSelectorOpen: false,
  setAddressSelectorOpen: (open) => set({ addressSelectorOpen: open }),

  checkLocationServiceability: async (targetState?: string, targetDistrict?: string, targetDistrictId?: string): Promise<boolean> => {
    const cur = get();
    const state = targetState ?? cur.selectedState;
    const district = targetDistrict ?? cur.selectedDistrict;
    const districtId = targetDistrictId ?? cur.selectedDistrictId;
    const townId = cur.selectedTownId;
    const serviceAreaId = cur.selectedServiceAreaId;
    const town = cur.selectedTown;
    const locality = cur.selectedLocality;
    const postalCode = cur.selectedPostalCode;
    const lat = cur.selectedLatitude ?? cur.detectedCoordinates?.latitude;
    const lng = cur.selectedLongitude ?? cur.detectedCoordinates?.longitude;
    const hasCoords = lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng);

    if (!state && !district && !districtId && !town && !locality && !postalCode && !hasCoords) {
      set({ isServiceable: false, availabilityStatus: 'LOCATION_REQUIRED', serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true });
    try {
      const queryParams = new URLSearchParams();
      if (state) queryParams.set('state', state);
      if (district) queryParams.set('district', district);
      if (districtId && !hasCoords) queryParams.set('districtId', districtId);
      if (townId && !hasCoords) queryParams.set('townId', townId);
      if (serviceAreaId && !hasCoords) queryParams.set('serviceAreaId', serviceAreaId);
      if (town) queryParams.set('town', town);
      if (locality) queryParams.set('locality', locality);
      if (postalCode) queryParams.set('postalCode', postalCode);
      if (cur.selectedPlaceId) queryParams.set('placeId', cur.selectedPlaceId);
      if (cur.formattedAddress) queryParams.set('formattedAddress', cur.formattedAddress);
      if (hasCoords) {
        queryParams.set('lat', String(lat));
        queryParams.set('lng', String(lng));
      }
      queryParams.set('role', 'CUSTOMER');
      queryParams.set('userRole', 'CUSTOMER');
      queryParams.set('source', 'CUSTOMER_WEB');

      const res = await fetch(`/api/serviceability/check?${queryParams.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const serviceable = Boolean(data.serviceable ?? data.isServiceable);
        const availabilityStatus = normalizeAvailabilityStatus(data.status, serviceable);
        const updatedState = data.state || state || '';
        const updatedDistrict = data.district || district || '';
        const updatedTown = data.town || town || '';
        const updatedLocality = data.locality || data.matchedServiceArea?.locality || data.serviceArea || locality || '';
        const updatedPostalCode = data.postalCode || data.pincode || postalCode || '';
        const updatedConfigVersion = data.configurationVersion ?? get().configurationVersion;
        const updatedFormattedAddress = data.resolvedAddress?.formattedAddress || cur.formattedAddress;

        set({
          isServiceable: serviceable,
          availabilityStatus,
          configurationVersion: updatedConfigVersion,
          serviceabilityDetails: data,
          selectedState: updatedState,
          selectedDistrict: updatedDistrict,
          selectedDistrictId: data.districtId || null,
          selectedTownId: data.townId || null,
          selectedServiceAreaId: data.serviceAreaId || null,
          selectedTown: updatedTown,
          selectedLocality: updatedLocality,
          selectedPostalCode: updatedPostalCode,
          formattedAddress: updatedFormattedAddress,
          isCheckingServiceability: false,
        });

        if (typeof window !== 'undefined' && (updatedDistrict || updatedLocality || updatedPostalCode || hasCoords)) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
              addressId: cur.selectedAddressId,
              districtId: data.districtId || null,
              townId: data.townId || null,
              serviceAreaId: data.serviceAreaId || null,
              placeId: cur.selectedPlaceId,
              state: updatedState,
              district: updatedDistrict,
              town: updatedTown,
              locality: updatedLocality,
              postalCode: updatedPostalCode,
              latitude: lat,
              longitude: lng,
              formattedAddress: updatedFormattedAddress,
              isManual: cur.isManualSelection,
              configurationVersion: updatedConfigVersion,
            }));
          } catch {
            // Storage quota or private browsing
          }
        }
        return serviceable;
      }
    } catch (err) {
      console.warn('Error checking location serviceability:', err);
    }
    set({ isCheckingServiceability: false });
    return get().isServiceable;
  },

  revalidateIfConfigStale: async (force = false) => {
    const cur = get();
    if (!cur.selectedDistrict && !cur.selectedLocality && !cur.selectedPostalCode && !cur.selectedDistrictId && cur.selectedLatitude === undefined) {
      return;
    }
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
    } catch {
      // Ignore silent background version check error
    }
  },

  setLocation: async (
    addressId,
    state,
    district,
    isManual = true,
    districtId = null,
    townId = null,
    serviceAreaId = null,
    extra
  ): Promise<boolean> => {
    const sanitizedDistrict = district || extra?.city || '';
    const sanitizedState = state || '';
    const sanitizedTown = extra?.town || '';
    const sanitizedLocality = extra?.locality || extra?.serviceArea || '';
    const sanitizedPostalCode = extra?.postalCode || '';
    const sanitizedLat = extra?.latitude;
    const sanitizedLng = extra?.longitude;
    const hasCoords = sanitizedLat !== undefined && sanitizedLng !== undefined && Number.isFinite(sanitizedLat) && Number.isFinite(sanitizedLng);

    if (!sanitizedState && !sanitizedDistrict && !sanitizedLocality && !districtId && !sanitizedPostalCode && !hasCoords) {
      set({
        selectedAddressId: addressId,
        selectedState: '',
        selectedDistrict: '',
        selectedTown: '',
        selectedLocality: '',
        selectedPostalCode: '',
        selectedLatitude: undefined,
        selectedLongitude: undefined,
        isServiceable: false,
        availabilityStatus: 'LOCATION_REQUIRED',
        isLocationHydrated: true,
        isCheckingServiceability: false,
      });
      return false;
    }

    set({
      selectedAddressId: addressId,
      selectedDistrictId: districtId,
      selectedTownId: townId,
      selectedServiceAreaId: serviceAreaId,
      selectedPlaceId: extra?.placeId,
      selectedState: sanitizedState,
      selectedDistrict: sanitizedDistrict,
      selectedTown: sanitizedTown,
      selectedLocality: sanitizedLocality,
      selectedPostalCode: sanitizedPostalCode,
      selectedLatitude: sanitizedLat,
      selectedLongitude: sanitizedLng,
      formattedAddress: extra?.formattedAddress,
      confirmedLocation: sanitizedState && sanitizedDistrict ? { state: sanitizedState, district: sanitizedDistrict } : null,
      isManualSelection: isManual,
      isLocationHydrated: true,
      isCheckingServiceability: true,
    });

    let serviceable = false;
    let details: ServiceabilityDetails | null = null;

    try {
      const queryParams = new URLSearchParams();
      if (sanitizedState) queryParams.set('state', sanitizedState);
      if (sanitizedDistrict) queryParams.set('district', sanitizedDistrict);
      if (extra?.city) queryParams.set('city', extra.city);
      if (sanitizedTown) queryParams.set('town', sanitizedTown);
      if (sanitizedLocality) queryParams.set('locality', sanitizedLocality);
      if (sanitizedPostalCode) queryParams.set('postalCode', sanitizedPostalCode);
      if (extra?.placeId) queryParams.set('placeId', extra.placeId);
      if (extra?.formattedAddress) queryParams.set('formattedAddress', extra.formattedAddress);
      if (hasCoords) {
        queryParams.set('lat', String(sanitizedLat));
        queryParams.set('lng', String(sanitizedLng));
      }
      if (districtId && !hasCoords) queryParams.set('districtId', districtId);
      if (townId && !hasCoords) queryParams.set('townId', townId);
      if (serviceAreaId && !hasCoords) queryParams.set('serviceAreaId', serviceAreaId);
      queryParams.set('role', 'CUSTOMER');
      queryParams.set('userRole', 'CUSTOMER');
      queryParams.set('source', extra?.source || 'CUSTOMER_WEB');

      const res = await fetch(`/api/serviceability/check?${queryParams.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        details = await res.json();
        serviceable = Boolean(details?.serviceable ?? details?.isServiceable);
      }
    } catch (err) {
      console.warn('Failed to verify serviceability during setLocation:', err);
    }

    const finalDistrictId = details?.districtId || (!hasCoords ? districtId : null);
    const finalTownId = details?.townId || (!hasCoords ? townId : null);
    const finalServiceAreaId = details?.serviceAreaId || (!hasCoords ? serviceAreaId : null);
    const finalState = details?.state || sanitizedState;
    const finalDistrict = details?.district || sanitizedDistrict;
    const finalTown = details?.town || sanitizedTown;
    const finalLocality = details?.locality || details?.matchedServiceArea?.locality || details?.serviceArea || sanitizedLocality;
    const finalPostalCode = details?.postalCode || details?.pincode || sanitizedPostalCode;
    const finalFormattedAddress = details?.resolvedAddress?.formattedAddress || extra?.formattedAddress;
    const availabilityStatus = normalizeAvailabilityStatus(details?.status, serviceable);

    set({
      isServiceable: serviceable,
      availabilityStatus,
      configurationVersion: details?.configurationVersion ?? get().configurationVersion,
      serviceabilityDetails: details,
      selectedState: finalState,
      selectedDistrict: finalDistrict,
      selectedTown: finalTown,
      selectedLocality: finalLocality,
      selectedPostalCode: finalPostalCode,
      formattedAddress: finalFormattedAddress,
      selectedDistrictId: finalDistrictId || null,
      selectedTownId: finalTownId || null,
      selectedServiceAreaId: finalServiceAreaId || null,
      isCheckingServiceability: false,
    });

    if (typeof window !== 'undefined' && (finalDistrict || finalLocality || finalPostalCode || hasCoords)) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          addressId,
          districtId: finalDistrictId,
          townId: finalTownId,
          serviceAreaId: finalServiceAreaId,
          placeId: extra?.placeId,
          state: finalState,
          district: finalDistrict,
          town: finalTown,
          locality: finalLocality,
          postalCode: finalPostalCode,
          latitude: sanitizedLat,
          longitude: sanitizedLng,
          formattedAddress: finalFormattedAddress,
          isManual,
          configurationVersion: details?.configurationVersion ?? get().configurationVersion,
        }));
      } catch {
        // Storage quota or private browsing
      }
    }

    return serviceable;
  },

  detectLocation: async (force = false) => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      if (get().selectedState && get().selectedDistrict) {
        await get().checkLocationServiceability();
      } else {
        set({ addressSelectorOpen: true });
      }
      return;
    }

    const currentIsManual = get().isManualSelection;
    if (currentIsManual && !force && get().selectedDistrict) {
      // Respect user's explicit selection
      await get().checkLocationServiceability();
      return;
    }

    set({ isDetectingLocation: true });

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          if (pos.timestamp && Date.now() - pos.timestamp > 60000) {
            throw new Error('Stale GPS reading rejected');
          }
          const { latitude, longitude } = pos.coords;
          const coords: DetectedCoordinates = { latitude, longitude };
          
          const res = await fetch('/api/locations/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              latitude,
              longitude,
              userRole: 'CUSTOMER',
              role: 'CUSTOMER',
              source: 'CUSTOMER_WEB',
            }),
          });

          if (res.ok) {
            const data = await res.json();
            const resolved = data.resolvedLocation || data.place;
            const serviceability = data.serviceability;

            if (resolved && (resolved.district || resolved.city || resolved.locality || resolved.postalCode)) {
              const district = resolved.district || serviceability?.district || resolved.city || '';
              const state = resolved.state || serviceability?.state || '';
              const town = resolved.town || serviceability?.town || '';
              const locality = resolved.locality || resolved.area || serviceability?.locality || resolved.serviceArea || '';
              const postalCode = resolved.postalCode || resolved.pincode || serviceability?.postalCode || '';
              const isServiceable = serviceability ? Boolean(serviceability.serviceable ?? serviceability.isServiceable) : false;
              const availabilityStatus = normalizeAvailabilityStatus(serviceability?.status, isServiceable);

              set({
                detectedCoordinates: coords,
                selectedLatitude: latitude,
                selectedLongitude: longitude,
                actualLocation: {
                  districtId: serviceability?.districtId || resolved.districtId,
                  townId: serviceability?.townId || resolved.townId,
                  serviceAreaId: serviceability?.serviceAreaId || resolved.serviceAreaId,
                  state,
                  district,
                  city: resolved.city || district,
                  town,
                  serviceArea: serviceability?.serviceArea || resolved.serviceArea || locality,
                  postalCode,
                  formattedAddress: resolved.formattedAddress,
                },
                confirmedLocation: state && district ? { state, district } : null,
                selectedDistrictId: serviceability?.districtId || resolved.districtId || null,
                selectedTownId: serviceability?.townId || resolved.townId || null,
                selectedServiceAreaId: serviceability?.serviceAreaId || resolved.serviceAreaId || null,
                selectedPlaceId: resolved.placeId,
                selectedState: state,
                selectedDistrict: district,
                selectedTown: town,
                selectedLocality: locality,
                selectedPostalCode: postalCode,
                formattedAddress: resolved.formattedAddress,
                isServiceable,
                availabilityStatus,
                configurationVersion: serviceability?.configurationVersion ?? get().configurationVersion,
                serviceabilityDetails: serviceability || null,
                isDetectingLocation: false,
                isManualSelection: false,
                isLocationHydrated: true,
                locationPermissionDenied: false,
              });

              localStorage.setItem(STORAGE_KEY, JSON.stringify({
                districtId: serviceability?.districtId || resolved.districtId || null,
                townId: serviceability?.townId || resolved.townId || null,
                serviceAreaId: serviceability?.serviceAreaId || resolved.serviceAreaId || null,
                placeId: resolved.placeId,
                state,
                district,
                town,
                locality,
                postalCode,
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
          console.warn('Coordinates resolution failed:', err);
        }

        const hasExisting = Boolean(get().selectedDistrict || get().selectedPostalCode || get().selectedLatitude !== undefined);
        // If resolution failed without a resolved district, ask for verification rather than showing Coming Soon
        set({
          isDetectingLocation: false,
          isLocationHydrated: true,
          isServiceable: hasExisting ? get().isServiceable : false,
          availabilityStatus: hasExisting ? get().availabilityStatus : 'LOCATION_VERIFICATION_REQUIRED',
        });
        if (!hasExisting) {
          set({ addressSelectorOpen: true });
        }
      },
      (error) => {
        console.warn('Geolocation denied or timed out:', error.message);
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(DENIED_KEY, 'true');
          } catch {}
        }
        const hasExisting = Boolean(get().selectedDistrict || get().selectedPostalCode || get().selectedLatitude !== undefined);
        set({
          locationPermissionDenied: true,
          isDetectingLocation: false,
          isLocationHydrated: true,
          availabilityStatus: hasExisting ? get().availabilityStatus : 'LOCATION_REQUIRED',
        });
        if (!hasExisting) {
          set({ addressSelectorOpen: true });
        }
      },
      { timeout: 10000, enableHighAccuracy: true, maximumAge: 0 }
    );
  },

  initLocationFromStorage: async () => {
    if (typeof window === 'undefined') return;

    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      const isDenied = localStorage.getItem(DENIED_KEY) === 'true';

      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.district || parsed.locality || parsed.postalCode || (parsed.latitude !== undefined && parsed.longitude !== undefined)) {
          set({
            selectedAddressId: parsed.addressId || null,
            selectedDistrictId: parsed.districtId || null,
            selectedTownId: parsed.townId || null,
            selectedServiceAreaId: parsed.serviceAreaId || null,
            selectedPlaceId: parsed.placeId,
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
            isLocationHydrated: true,
          });

          // Always revalidate against backend Single Source of Truth
          await get().checkLocationServiceability(parsed.state, parsed.district, parsed.districtId);
          return;
        }
      }

      // Fresh visit with no stored location: attempt GPS detection if not denied
      if (!isDenied) {
        await get().detectLocation(false);
        set({ isLocationHydrated: true });
      } else {
        set({
          locationPermissionDenied: true,
          availabilityStatus: 'LOCATION_REQUIRED',
          isLocationHydrated: true,
          addressSelectorOpen: true,
        });
      }
    } catch {
      set({ availabilityStatus: 'LOCATION_REQUIRED', isLocationHydrated: true, addressSelectorOpen: true });
    }
  },
}));
