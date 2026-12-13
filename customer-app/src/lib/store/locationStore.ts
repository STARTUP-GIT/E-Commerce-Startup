import { create } from 'zustand';
import { acquireBestGeolocationFix, classifyGpsConfidence, type LocationConfidenceLevel } from '../googleMaps';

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
    localityName?: string | null;
    geometryType?: string | null;
    priority?: number;
  } | null;
  matchedArea?: {
    id: string;
    name: string;
    localityName?: string | null;
    priority?: number;
  } | null;
  address?: {
    formattedAddress?: string;
    locality?: string;
    city?: string;
    district?: string;
    state?: string;
    pincode?: string;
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
  configVersion?: number;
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
  accuracyMeters?: number | null;
  confidence?: LocationConfidenceLevel;
  timestamp?: number;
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
  selectedNeighbourhood?: string;
  selectedSublocality?: string;
  selectedPostalCode: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  formattedAddress?: string;
  accuracyMeters: number | null;
  locationConfidence: LocationConfidenceLevel | null;
  locationSource: string | null;
  locationUpdatedAt: string | null;
  locationError: string | null;
  locationErrorCode: string | null;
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
      neighbourhood?: string;
      sublocality?: string;
      postalCode?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number | null;
      locationSource?: string;
      formattedAddress?: string;
      placeId?: string;
      source?: string;
    }
  ) => Promise<boolean>;
  checkLocationServiceability: (state?: string, district?: string, districtId?: string) => Promise<boolean>;
  revalidateIfConfigStale: (force?: boolean) => Promise<void>;
  detectLocation: (force?: boolean) => Promise<boolean>;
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
  selectedNeighbourhood: undefined,
  selectedSublocality: undefined,
  selectedPostalCode: '',
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  formattedAddress: undefined,
  accuracyMeters: null,
  locationConfidence: null,
  locationSource: null,
  locationUpdatedAt: null,
  locationError: null,
  locationErrorCode: null,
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
    // Never fall back to stale detectedCoordinates when user made a manual district/address selection
    const lat = cur.selectedLatitude;
    const lng = cur.selectedLongitude;
    const hasCoords = lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng);

    if (!state && !district && !districtId && !town && !locality && !postalCode && !hasCoords) {
      set({ isServiceable: false, availabilityStatus: 'LOCATION_REQUIRED', serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true, locationError: null });
    try {
      const queryParams = new URLSearchParams();
      if (state) queryParams.set('state', state);
      if (district) queryParams.set('district', district);
      if (districtId && !hasCoords) queryParams.set('districtId', districtId);
      if (townId && !hasCoords) queryParams.set('townId', townId);
      if (serviceAreaId && !hasCoords) queryParams.set('serviceAreaId', serviceAreaId);
      if (town) queryParams.set('town', town);
      if (locality) queryParams.set('locality', locality);
      if (cur.selectedNeighbourhood) queryParams.set('neighbourhood', cur.selectedNeighbourhood);
      if (cur.selectedSublocality) queryParams.set('sublocality', cur.selectedSublocality);
      if (postalCode) queryParams.set('postalCode', postalCode);
      if (cur.selectedPlaceId) queryParams.set('placeId', cur.selectedPlaceId);
      if (cur.formattedAddress) queryParams.set('formattedAddress', cur.formattedAddress);
      if (hasCoords) {
        queryParams.set('lat', String(lat));
        queryParams.set('lng', String(lng));
      }
      if (cur.accuracyMeters !== null && cur.accuracyMeters !== undefined) {
        queryParams.set('accuracyMeters', String(cur.accuracyMeters));
      }
      if (cur.locationSource) {
        queryParams.set('locationSource', cur.locationSource);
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
        const updatedLocality =
          data.locality ||
          data.matchedServiceArea?.localityName ||
          data.matchedServiceArea?.locality ||
          data.matchedArea?.localityName ||
          data.serviceArea ||
          locality ||
          '';
        const updatedPostalCode = data.postalCode || data.pincode || postalCode || '';
        const updatedConfigVersion = data.configurationVersion ?? data.configVersion ?? get().configurationVersion;
        const updatedFormattedAddress = data.address?.formattedAddress || data.resolvedAddress?.formattedAddress || cur.formattedAddress;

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
              neighbourhood: cur.selectedNeighbourhood,
              sublocality: cur.selectedSublocality,
              postalCode: updatedPostalCode,
              latitude: lat,
              longitude: lng,
              accuracyMeters: cur.accuracyMeters,
              locationConfidence: cur.locationConfidence,
              locationSource: cur.locationSource,
              locationUpdatedAt: cur.locationUpdatedAt,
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
      set({
        isCheckingServiceability: false,
        isServiceable: false,
        availabilityStatus: 'SERVICEABILITY_CHECK_FAILED',
        locationError: 'Service availability check could not be completed. Please retry.',
      });
      return false;
    } catch (err) {
      console.warn('Error checking location serviceability:', err);
      set({
        isCheckingServiceability: false,
        isServiceable: false,
        availabilityStatus: 'SERVICEABILITY_CHECK_FAILED',
        locationError: 'Unable to reach location service. Please check your connection and retry.',
      });
      return false;
    }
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
    const derivedLocSource =
      extra?.locationSource ||
      (extra?.placeId ? 'GOOGLE_PLACES' : hasCoords && !isManual ? 'DEVICE_GPS' : hasCoords ? 'MAP_PIN_SELECTED' : 'MANUALLY_ENTERED');
    const derivedConfidence: LocationConfidenceLevel =
      derivedLocSource === 'MAP_PIN_SELECTED' || derivedLocSource === 'GOOGLE_PLACES' || derivedLocSource === 'MANUALLY_ENTERED' || derivedLocSource === 'SAVED_ADDRESS'
        ? 'MANUAL'
        : classifyGpsConfidence(extra?.accuracyMeters);
    const updatedTimestamp = new Date().toISOString();

    if (!sanitizedState && !sanitizedDistrict && !sanitizedLocality && !districtId && !sanitizedPostalCode && !hasCoords) {
      set({
        selectedAddressId: addressId,
        selectedState: '',
        selectedDistrict: '',
        selectedTown: '',
        selectedLocality: '',
        selectedNeighbourhood: undefined,
        selectedSublocality: undefined,
        selectedPostalCode: '',
        selectedLatitude: undefined,
        selectedLongitude: undefined,
        accuracyMeters: null,
        locationConfidence: null,
        locationSource: null,
        locationUpdatedAt: null,
        locationError: null,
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
      selectedNeighbourhood: extra?.neighbourhood,
      selectedSublocality: extra?.sublocality,
      selectedPostalCode: sanitizedPostalCode,
      selectedLatitude: sanitizedLat,
      selectedLongitude: sanitizedLng,
      accuracyMeters: extra?.accuracyMeters ?? null,
      locationConfidence: derivedConfidence,
      locationSource: derivedLocSource,
      locationUpdatedAt: updatedTimestamp,
      locationError: null,
      locationErrorCode: null,
      formattedAddress: extra?.formattedAddress,
      confirmedLocation: sanitizedState && sanitizedDistrict ? { state: sanitizedState, district: sanitizedDistrict } : null,
      isManualSelection: isManual,
      isLocationHydrated: true,
      isCheckingServiceability: true,
    });

    let serviceable = false;
    let details: ServiceabilityDetails | null = null;
    let checkSucceeded = false;

    try {
      const queryParams = new URLSearchParams();
      if (sanitizedState) queryParams.set('state', sanitizedState);
      if (sanitizedDistrict) queryParams.set('district', sanitizedDistrict);
      if (extra?.city) queryParams.set('city', extra.city);
      if (sanitizedTown) queryParams.set('town', sanitizedTown);
      if (sanitizedLocality) queryParams.set('locality', sanitizedLocality);
      if (extra?.neighbourhood) queryParams.set('neighbourhood', extra.neighbourhood);
      if (extra?.sublocality) queryParams.set('sublocality', extra.sublocality);
      if (sanitizedPostalCode) queryParams.set('postalCode', sanitizedPostalCode);
      if (extra?.placeId) queryParams.set('placeId', extra.placeId);
      if (extra?.formattedAddress) queryParams.set('formattedAddress', extra.formattedAddress);
      if (hasCoords) {
        queryParams.set('lat', String(sanitizedLat));
        queryParams.set('lng', String(sanitizedLng));
      }
      if (extra?.accuracyMeters !== null && extra?.accuracyMeters !== undefined) {
        queryParams.set('accuracyMeters', String(extra.accuracyMeters));
      }
      queryParams.set('locationSource', derivedLocSource);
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
        checkSucceeded = true;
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
    const finalLocality =
      details?.locality ||
      details?.matchedServiceArea?.localityName ||
      details?.matchedServiceArea?.locality ||
      details?.matchedArea?.localityName ||
      details?.serviceArea ||
      sanitizedLocality;
    const finalPostalCode = details?.postalCode || details?.pincode || sanitizedPostalCode;
    const finalFormattedAddress = details?.address?.formattedAddress || details?.resolvedAddress?.formattedAddress || extra?.formattedAddress;
    // Never misclassify a backend/network error as Coming Soon (UNCONFIGURED)
    const availabilityStatus: AvailabilityStatus = checkSucceeded
      ? normalizeAvailabilityStatus(details?.status, serviceable)
      : 'SERVICEABILITY_CHECK_FAILED';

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
      locationError: checkSucceeded ? null : 'Service availability check failed. Please retry.',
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
          neighbourhood: extra?.neighbourhood,
          sublocality: extra?.sublocality,
          postalCode: finalPostalCode,
          latitude: sanitizedLat,
          longitude: sanitizedLng,
          accuracyMeters: extra?.accuracyMeters ?? null,
          locationConfidence: derivedConfidence,
          locationSource: derivedLocSource,
          locationUpdatedAt: updatedTimestamp,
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

  detectLocation: async (force = false): Promise<boolean> => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      if (!force && get().selectedState && get().selectedDistrict) {
        return await get().checkLocationServiceability();
      }
      set({
        locationError: 'Browser geolocation is not supported on this device. Please search or select your address.',
        locationErrorCode: 'UNSUPPORTED',
        isDetectingLocation: false,
        isLocationHydrated: true,
        addressSelectorOpen: true,
      });
      return false;
    }

    const currentIsManual = get().isManualSelection;
    if (currentIsManual && !force && get().selectedDistrict) {
      // Respect user's explicit selection
      return await get().checkLocationServiceability();
    }

    if (force) {
      try {
        localStorage.removeItem(DENIED_KEY);
      } catch {}
    }

    set({ isDetectingLocation: true, locationError: null, locationErrorCode: null });

    const gps = await acquireBestGeolocationFix({
      timeoutMs: 12000,
      settleWindowMs: 3500,
      targetAccuracyMeters: 25,
    });

    if (!gps.ok) {
      if (gps.code === 'PERMISSION_DENIED') {
        try {
          localStorage.setItem(DENIED_KEY, 'true');
        } catch {}
      }
      // Record device GPS acquisition failure telemetry without substituting coordinates
      fetch('/api/locations/acquire', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'DEVICE_GPS',
          platform: 'WEB',
          appSource: 'CUSTOMER_WEB',
          permissionState: gps.code === 'PERMISSION_DENIED' ? 'DENIED' : 'GRANTED',
          deviceError: gps.code === 'PERMISSION_DENIED' ? 'PERMISSION_DENIED' : gps.code === 'TIMEOUT' ? 'LOCATION_TIMEOUT' : 'GPS_DISABLED',
        }),
      }).catch(() => {});

      const hasExisting = Boolean(get().selectedDistrict || get().selectedPostalCode || get().selectedLatitude !== undefined);
      set({
        locationPermissionDenied: gps.code === 'PERMISSION_DENIED',
        locationError: gps.message,
        locationErrorCode: gps.code,
        isDetectingLocation: false,
        isLocationHydrated: true,
        availabilityStatus: hasExisting ? get().availabilityStatus : 'LOCATION_UNAVAILABLE',
        addressSelectorOpen: hasExisting ? get().addressSelectorOpen : true,
      });
      return false;
    }

    const { latitude, longitude, accuracyMeters, confidence, timestamp } = gps;
    const coords: DetectedCoordinates = {
      latitude,
      longitude,
      accuracyMeters,
      confidence,
      timestamp,
    };
    const timestampIso = new Date(timestamp).toISOString();

    // Record exact GPS acquisition before resolution (non-blocking if offline)
    fetch('/api/locations/acquire', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        latitude,
        longitude,
        accuracyMeters,
        capturedAt: timestampIso,
        source: 'DEVICE_GPS',
        platform: 'WEB',
        appSource: 'CUSTOMER_WEB',
        permissionState: 'GRANTED',
      }),
    }).catch(() => {});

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
          userRole: 'CUSTOMER',
          role: 'CUSTOMER',
          source: 'CUSTOMER_WEB',
        }),
      });

      if (res.ok) {
        const data = await res.json();
        const resolved = data.resolvedLocation || data.place;
        const serviceability = data.serviceability;

        if (resolved || serviceability?.district || serviceability?.hierarchy?.district?.name || serviceability?.matchedServiceArea || serviceability?.matchedArea) {
          const district =
            resolved?.district ||
            serviceability?.district ||
            serviceability?.hierarchy?.district?.name ||
            resolved?.city ||
            '';
          const state =
            resolved?.state ||
            serviceability?.state ||
            serviceability?.address?.state ||
            '';
          const town =
            resolved?.town ||
            serviceability?.town ||
            serviceability?.hierarchy?.town?.name ||
            '';
          const locality =
            serviceability?.locality ||
            serviceability?.hierarchy?.locality?.name ||
            serviceability?.matchedServiceArea?.localityName ||
            serviceability?.matchedArea?.localityName ||
            serviceability?.matchedServiceArea?.name ||
            serviceability?.matchedArea?.name ||
            resolved?.locality ||
            resolved?.sublocality ||
            resolved?.area ||
            resolved?.serviceArea ||
            '';
          const postalCode =
            resolved?.postalCode ||
            resolved?.pincode ||
            serviceability?.postalCode ||
            serviceability?.address?.pincode ||
            '';
          const distId = serviceability?.districtId || serviceability?.hierarchy?.district?.id || resolved?.districtId || null;
          const tId = serviceability?.townId || serviceability?.hierarchy?.town?.id || resolved?.townId || null;
          const saId = serviceability?.serviceAreaId || serviceability?.matchedServiceArea?.id || serviceability?.matchedArea?.id || resolved?.serviceAreaId || null;
          const cfgVer = serviceability?.configurationVersion ?? serviceability?.configVersion ?? get().configurationVersion;
          const isServiceable = serviceability ? Boolean(serviceability.serviceable ?? serviceability.isServiceable) : false;
          const availabilityStatus = normalizeAvailabilityStatus(serviceability?.status, isServiceable);

          try {
            localStorage.removeItem(DENIED_KEY);
          } catch {}

          set({
            selectedAddressId: null,
            detectedCoordinates: coords,
            selectedLatitude: latitude,
            selectedLongitude: longitude,
            accuracyMeters,
            locationConfidence: confidence,
            locationSource: 'DEVICE_GPS',
            locationUpdatedAt: timestampIso,
            locationError: null,
            locationErrorCode: null,
            actualLocation: {
              districtId: distId || undefined,
              townId: tId || undefined,
              serviceAreaId: saId || undefined,
              state,
              district,
              city: resolved?.city || district,
              town,
              serviceArea: serviceability?.serviceArea || serviceability?.matchedArea?.name || resolved?.serviceArea || locality,
              postalCode,
              formattedAddress: resolved?.formattedAddress || serviceability?.address?.formattedAddress,
            },
            confirmedLocation: state && district ? { state, district } : null,
            selectedDistrictId: distId,
            selectedTownId: tId,
            selectedServiceAreaId: saId,
            selectedPlaceId: resolved?.placeId,
            selectedState: state,
            selectedDistrict: district,
            selectedTown: town,
            selectedLocality: locality,
            selectedNeighbourhood: resolved?.neighbourhood || resolved?.area,
            selectedSublocality: resolved?.sublocality,
            selectedPostalCode: postalCode,
            formattedAddress: resolved?.formattedAddress || serviceability?.address?.formattedAddress,
            isServiceable,
            availabilityStatus,
            configurationVersion: cfgVer,
            serviceabilityDetails: serviceability || null,
            isDetectingLocation: false,
            isManualSelection: false,
            isLocationHydrated: true,
            locationPermissionDenied: false,
          });

          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify({
              districtId: distId,
              townId: tId,
              serviceAreaId: saId,
              placeId: resolved?.placeId,
              state,
              district,
              town,
              locality,
              neighbourhood: resolved?.neighbourhood || resolved?.area,
              sublocality: resolved?.sublocality,
              postalCode,
              latitude,
              longitude,
              accuracyMeters,
              locationConfidence: confidence,
              locationSource: 'DEVICE_GPS',
              locationUpdatedAt: timestampIso,
              formattedAddress: resolved?.formattedAddress || serviceability?.address?.formattedAddress,
              isManual: false,
              configurationVersion: cfgVer,
            }));
          } catch {}
          return true;
        }
      }
    } catch (err) {
      console.warn('Coordinates resolution failed:', err);
    }

    // Coordinates were acquired cleanly, but Google Maps / backend resolution failed
    set({
      detectedCoordinates: coords,
      selectedLatitude: latitude,
      selectedLongitude: longitude,
      accuracyMeters,
      locationConfidence: confidence,
      locationSource: 'DEVICE_GPS',
      locationUpdatedAt: timestampIso,
      isDetectingLocation: false,
      isLocationHydrated: true,
      isServiceable: false,
      availabilityStatus: 'LOCATION_VERIFICATION_REQUIRED',
      locationError: 'GPS coordinates were detected, but address resolution temporarily failed. Please retry or select your area manually.',
      addressSelectorOpen: true,
    });
    return false;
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
            selectedNeighbourhood: parsed.neighbourhood,
            selectedSublocality: parsed.sublocality,
            selectedPostalCode: parsed.postalCode || '',
            selectedLatitude: parsed.latitude,
            selectedLongitude: parsed.longitude,
            accuracyMeters: parsed.accuracyMeters ?? null,
            locationConfidence: parsed.locationConfidence ?? null,
            locationSource: parsed.locationSource ?? (parsed.isManual ? 'MANUALLY_ENTERED' : 'DEVICE_GPS'),
            locationUpdatedAt: parsed.locationUpdatedAt ?? null,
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
          locationError: 'Location permission was previously blocked. Tap "Use Current Location" to retry or search your area manually.',
          locationErrorCode: 'PERMISSION_DENIED',
          isLocationHydrated: true,
          addressSelectorOpen: true,
        });
      }
    } catch {
      set({ availabilityStatus: 'LOCATION_REQUIRED', isLocationHydrated: true, addressSelectorOpen: true });
    }
  },
}));
