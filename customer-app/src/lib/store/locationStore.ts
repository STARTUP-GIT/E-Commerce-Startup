import { create } from 'zustand';

export interface ServiceabilityDetails {
  isServiceable?: boolean;
  serviceable?: boolean;
  status?: string;
  availabilityStatus?: 'AVAILABLE' | 'COMING_SOON' | 'LOCATION_REQUIRED' | 'LOCATION_VERIFICATION_REQUIRED';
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
  selectedState: string;
  selectedDistrict: string;
  selectedTown: string;
  selectedLocality: string;
  selectedPostalCode: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  formattedAddress?: string;
  isManualSelection: boolean;
  
  // 5. Location availability & serviceability status
  isServiceable: boolean;
  availabilityStatus: 'AVAILABLE' | 'COMING_SOON' | 'LOCATION_REQUIRED' | 'LOCATION_VERIFICATION_REQUIRED';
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
  selectedState: '',
  selectedDistrict: '',
  selectedTown: '',
  selectedLocality: '',
  selectedPostalCode: '',
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  formattedAddress: undefined,
  isManualSelection: false,
  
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

    if (!state && !district && !districtId && !town && !locality && !postalCode && (lat === undefined || lng === undefined)) {
      set({ isServiceable: false, availabilityStatus: 'LOCATION_REQUIRED', serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true });
    try {
      const queryParams = new URLSearchParams();
      if (state) queryParams.set('state', state);
      if (district) queryParams.set('district', district);
      if (districtId) queryParams.set('districtId', districtId);
      if (townId) queryParams.set('townId', townId);
      if (serviceAreaId) queryParams.set('serviceAreaId', serviceAreaId);
      if (town) queryParams.set('town', town);
      if (locality) queryParams.set('locality', locality);
      if (postalCode) queryParams.set('postalCode', postalCode);
      if (lat !== undefined && lng !== undefined) {
        queryParams.set('lat', String(lat));
        queryParams.set('lng', String(lng));
      }
      queryParams.set('role', 'CUSTOMER');
      queryParams.set('userRole', 'CUSTOMER');

      const res = await fetch(`/api/serviceability/check?${queryParams.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        const serviceable = Boolean(data.serviceable ?? data.isServiceable);
        const availabilityStatus =
          data.status === 'LOCATION_REQUIRED' ||
          data.status === 'LOCATION_VERIFICATION_REQUIRED' ||
          data.status === 'COMING_SOON' ||
          data.status === 'AVAILABLE'
            ? data.status
            : serviceable
              ? 'AVAILABLE'
              : 'COMING_SOON';
        set({
          isServiceable: serviceable,
          availabilityStatus,
          configurationVersion: data.configurationVersion ?? get().configurationVersion,
          serviceabilityDetails: data,
          selectedDistrictId: data.districtId || districtId || null,
          selectedTownId: data.townId || townId || null,
          selectedServiceAreaId: data.serviceAreaId || serviceAreaId || null,
          selectedTown: data.town || town || '',
          selectedLocality: data.locality || data.serviceArea || locality || '',
          selectedPostalCode: data.postalCode || postalCode || '',
          isCheckingServiceability: false,
        });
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
    if (!cur.selectedDistrict && !cur.selectedPostalCode && !cur.selectedDistrictId && cur.selectedLatitude === undefined) {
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
    const sanitizedLocality = extra?.serviceArea || extra?.locality || '';
    const sanitizedPostalCode = extra?.postalCode || '';
    const sanitizedLat = extra?.latitude;
    const sanitizedLng = extra?.longitude;

    if (!sanitizedState && !sanitizedDistrict && !districtId && !sanitizedPostalCode && sanitizedLat === undefined) {
      set({
        selectedAddressId: addressId,
        selectedState: '',
        selectedDistrict: '',
        isServiceable: false,
        availabilityStatus: 'LOCATION_REQUIRED',
        isCheckingServiceability: false,
      });
      return false;
    }

    set({ 
      selectedAddressId: addressId,
      selectedDistrictId: districtId,
      selectedTownId: townId,
      selectedServiceAreaId: serviceAreaId,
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
      const queryParams = new URLSearchParams();
      if (sanitizedState) queryParams.set('state', sanitizedState);
      if (sanitizedDistrict) queryParams.set('district', sanitizedDistrict);
      if (extra?.city) queryParams.set('city', extra.city);
      if (sanitizedTown) queryParams.set('town', sanitizedTown);
      if (sanitizedLocality) queryParams.set('locality', sanitizedLocality);
      if (sanitizedPostalCode) queryParams.set('postalCode', sanitizedPostalCode);
      if (sanitizedLat !== undefined && sanitizedLng !== undefined) {
        queryParams.set('lat', String(sanitizedLat));
        queryParams.set('lng', String(sanitizedLng));
      }
      if (districtId) queryParams.set('districtId', districtId);
      if (townId) queryParams.set('townId', townId);
      if (serviceAreaId) queryParams.set('serviceAreaId', serviceAreaId);
      queryParams.set('role', 'CUSTOMER');
      queryParams.set('userRole', 'CUSTOMER');

      const res = await fetch(`/api/serviceability/check?${queryParams.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        details = await res.json();
        serviceable = Boolean(details?.serviceable ?? details?.isServiceable);
      }
    } catch (err) {
      console.warn('Failed to verify serviceability during setLocation:', err);
    }

    const finalDistrictId = details?.districtId || districtId;
    const finalTownId = details?.townId || townId;
    const finalServiceAreaId = details?.serviceAreaId || serviceAreaId;
    const finalState = details?.state || sanitizedState;
    const finalDistrict = details?.district || sanitizedDistrict;
    const finalTown = details?.town || sanitizedTown;
    const finalLocality = details?.locality || details?.serviceArea || sanitizedLocality;
    const finalPostalCode = details?.postalCode || sanitizedPostalCode;
    const availabilityStatus =
      details?.status === 'LOCATION_REQUIRED' ||
      details?.status === 'LOCATION_VERIFICATION_REQUIRED' ||
      details?.status === 'COMING_SOON' ||
      details?.status === 'AVAILABLE'
        ? (details.status as any)
        : serviceable
          ? 'AVAILABLE'
          : 'COMING_SOON';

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
      selectedDistrictId: finalDistrictId || null,
      selectedTownId: finalTownId || null,
      selectedServiceAreaId: finalServiceAreaId || null,
      isCheckingServiceability: false,
    });

    if (typeof window !== 'undefined' && (finalDistrict || finalPostalCode || sanitizedLat !== undefined)) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({
          addressId,
          districtId: finalDistrictId,
          townId: finalTownId,
          serviceAreaId: finalServiceAreaId,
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
                  districtId: resolved.districtId || serviceability?.districtId,
                  townId: resolved.townId || serviceability?.townId,
                  serviceAreaId: resolved.serviceAreaId || serviceability?.serviceAreaId,
                  state,
                  district,
                  city: resolved.city || district,
                  town: resolved.town || serviceability?.town,
                  serviceArea: resolved.serviceArea || resolved.area || serviceability?.serviceArea,
                  postalCode: resolved.postalCode || serviceability?.postalCode,
                  formattedAddress: resolved.formattedAddress,
                },
                selectedDistrictId: resolved.districtId || serviceability?.districtId || null,
                selectedTownId: resolved.townId || serviceability?.townId || null,
                selectedServiceAreaId: resolved.serviceAreaId || serviceability?.serviceAreaId || null,
                selectedState: state,
                selectedDistrict: district,
                selectedTown: resolved.town || serviceability?.town || '',
                selectedLocality: resolved.serviceArea || resolved.area || serviceability?.locality || '',
                selectedPostalCode: resolved.postalCode || serviceability?.postalCode || '',
                formattedAddress: resolved.formattedAddress,
                isServiceable,
                availabilityStatus: isServiceable ? 'AVAILABLE' : 'COMING_SOON',
                configurationVersion: serviceability?.configurationVersion ?? get().configurationVersion,
                serviceabilityDetails: serviceability || null,
                isDetectingLocation: false,
                isManualSelection: false,
                locationPermissionDenied: false,
              });

              localStorage.setItem(STORAGE_KEY, JSON.stringify({
                districtId: resolved.districtId || serviceability?.districtId,
                townId: resolved.townId || serviceability?.townId,
                serviceAreaId: resolved.serviceAreaId || serviceability?.serviceAreaId,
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
          console.warn('Coordinates resolution failed:', err);
        }
        
        // If resolution failed without a resolved district, ask for verification rather than showing Coming Soon
        set({
          isDetectingLocation: false,
          isServiceable: false,
          availabilityStatus: get().selectedDistrict ? get().availabilityStatus : 'LOCATION_VERIFICATION_REQUIRED',
        });
        if (!get().selectedDistrict) {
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
        set({
          locationPermissionDenied: true,
          isDetectingLocation: false,
        });
        if (!get().selectedDistrict) {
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
        if (parsed.district || parsed.postalCode || parsed.latitude !== undefined) {
          set({
            selectedAddressId: parsed.addressId || null,
            selectedDistrictId: parsed.districtId || null,
            selectedTownId: parsed.townId || null,
            selectedServiceAreaId: parsed.serviceAreaId || null,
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

          // Always revalidate against backend Single Source of Truth
          await get().checkLocationServiceability(parsed.state, parsed.district, parsed.districtId);
          return;
        }
      }

      // Fresh visit with no stored location: attempt GPS detection if not denied
      if (!isDenied) {
        await get().detectLocation(false);
      } else {
        set({
          locationPermissionDenied: true,
          availabilityStatus: 'LOCATION_REQUIRED',
          addressSelectorOpen: true,
        });
      }
    } catch {
      set({ availabilityStatus: 'LOCATION_REQUIRED', addressSelectorOpen: true });
    }
  },
}));
