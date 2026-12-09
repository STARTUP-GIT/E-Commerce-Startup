import { create } from 'zustand';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import AsyncStorage from '@react-native-async-storage/async-storage';
import axiosInstance from '@/lib/axios/axiosInstance';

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
  town?: string;
  locality?: string;
  postalCode?: string;
  pincode?: string;
  configurationVersion?: number;
  matchedServiceArea?: { id: string; name: string; locality?: string | null } | null;
  resolvedAddress?: { formattedAddress?: string; locality?: string; district?: string; state?: string; pincode?: string } | null;
}

export interface SellerLocationExtra {
  city?: string;
  town?: string;
  locality?: string;
  postalCode?: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number | null;
  locationSource?: string;
  formattedAddress?: string;
  placeId?: string;
}

function normalizeStatus(status: unknown, serviceable: boolean): AvailabilityStatus {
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

  // Selected location tracking
  selectedState: string;
  selectedDistrict: string;
  selectedTown: string;
  selectedLocality: string;
  selectedPostalCode: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  selectedPlaceId?: string;
  accuracyMeters: number | null;
  locationSource: string | null;
  locationError: string | null;
  configurationVersion: number | null;
  formattedAddress?: string;
  isManualSelection: boolean;

  // Serviceability & availability
  isServiceable: boolean;
  availabilityStatus: AvailabilityStatus;
  isCheckingServiceability: boolean;
  isDetectingLocation: boolean;
  locationPermissionDenied: boolean;
  serviceabilityDetails: ServiceabilityDetails | null;

  // Actions
  setLocation: (state: string, district: string, isManual?: boolean, extra?: SellerLocationExtra) => Promise<boolean>;
  checkLocationServiceability: (state?: string, district?: string, extra?: SellerLocationExtra) => Promise<boolean>;
  revalidateIfConfigStale: (force?: boolean) => Promise<void>;
  detectLocation: (force?: boolean) => Promise<void>;
  initLocationFromStorage: () => Promise<void>;
}

const STORAGE_KEY = 'atlasbasket_seller_location';
const PERMISSION_ASKED_KEY = 'atlasbasket_seller_location_asked';
const PERMISSION_DENIED_KEY = 'atlasbasket_seller_location_denied';
const IS_MANUAL_KEY = 'atlasbasket_seller_location_is_manual';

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
      onClose: onClose,
    }),
  activeStates: [],
  districtRequired: true,
  setActiveStatesData: (states, districtRequired) => set({ activeStates: states, districtRequired }),

  // Initial location values
  selectedState: '',
  selectedDistrict: '',
  selectedTown: '',
  selectedLocality: '',
  selectedPostalCode: '',
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  selectedPlaceId: undefined,
  accuracyMeters: null,
  locationSource: null,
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

  checkLocationServiceability: async (targetState?: string, targetDistrict?: string, extra?: SellerLocationExtra): Promise<boolean> => {
    const cur = get();
    const state = targetState ?? cur.selectedState;
    const district = targetDistrict ?? cur.selectedDistrict;
    const locality = extra?.locality ?? cur.selectedLocality;
    const postalCode = extra?.postalCode ?? cur.selectedPostalCode;
    const lat = extra?.latitude ?? cur.selectedLatitude;
    const lng = extra?.longitude ?? cur.selectedLongitude;
    const placeId = extra?.placeId ?? cur.selectedPlaceId;

    if (!state && !district && !locality && !postalCode && lat === undefined) {
      set({ isServiceable: false, availabilityStatus: 'LOCATION_REQUIRED', serviceabilityDetails: null });
      return false;
    }

    set({ isCheckingServiceability: true });
    try {
      const params = new URLSearchParams();
      if (state) params.set('state', state);
      if (district) params.set('district', district);
      if (extra?.town ?? cur.selectedTown) params.set('town', (extra?.town ?? cur.selectedTown)!);
      if (locality) params.set('locality', locality);
      if (postalCode) params.set('postalCode', postalCode);
      if (placeId) params.set('placeId', placeId);
      if (lat !== undefined && lng !== undefined) {
        params.set('lat', String(lat));
        params.set('lng', String(lng));
      }
      const accVal = extra?.accuracyMeters ?? cur.accuracyMeters;
      if (accVal !== null && accVal !== undefined) {
        params.set('accuracyMeters', String(Math.round(accVal)));
      }
      if (extra?.locationSource ?? cur.locationSource) {
        params.set('locationSource', (extra?.locationSource ?? cur.locationSource)!);
      }
      params.set('role', 'SELLER');
      params.set('userRole', 'SELLER');
      params.set('source', 'SELLER_MOBILE');

      const res = await axiosInstance.get(
        `/api/serviceability/check?${params.toString()}`,
        { headers: { 'Cache-Control': 'no-cache' } }
      );
      const data = res.data;
      const serviceable = Boolean(data.serviceable ?? data.isServiceable);
      const nextStatus = normalizeStatus(data.status, serviceable);
      const nextState = data.state || state;
      const nextDistrict = data.district || district;
      const nextTown = data.town || cur.selectedTown || '';
      const nextLocality = data.locality || data.matchedServiceArea?.locality || data.serviceArea || locality || '';
      const nextPostal = data.postalCode || data.pincode || postalCode || '';
      const nextVersion = data.configurationVersion ?? cur.configurationVersion;
      const nextFormatted = data.resolvedAddress?.formattedAddress || extra?.formattedAddress || cur.formattedAddress;

      set({
        isServiceable: serviceable,
        availabilityStatus: nextStatus,
        serviceabilityDetails: data,
        selectedState: nextState,
        selectedDistrict: nextDistrict,
        selectedTown: nextTown,
        selectedLocality: nextLocality,
        selectedPostalCode: nextPostal,
        formattedAddress: nextFormatted,
        configurationVersion: nextVersion,
        isCheckingServiceability: false,
      });

      await AsyncStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          state: nextState,
          district: nextDistrict,
          town: nextTown,
          locality: nextLocality,
          postalCode: nextPostal,
          latitude: lat,
          longitude: lng,
          placeId,
          formattedAddress: nextFormatted,
          isManual: cur.isManualSelection,
          configurationVersion: nextVersion,
        })
      ).catch(() => {});

      return serviceable;
    } catch (err) {
      console.warn('Seller serviceability check error:', err);
      set({
        isCheckingServiceability: false,
        availabilityStatus: 'SERVICEABILITY_CHECK_FAILED',
        locationError: 'Unable to verify seller serviceability right now. Please retry.',
      });
      return false;
    }
  },

  revalidateIfConfigStale: async (force = false) => {
    const cur = get();
    if (!cur.selectedDistrict && !cur.selectedLocality && !cur.selectedPostalCode && cur.selectedLatitude === undefined) return;
    if (force) {
      await cur.checkLocationServiceability();
      return;
    }
    try {
      const res = await axiosInstance.get('/api/locations/version', { headers: { 'Cache-Control': 'no-cache' } });
      const latestVersion = Number(res.data?.version ?? res.data?.configurationVersion);
      if (latestVersion && cur.configurationVersion !== latestVersion) {
        await get().checkLocationServiceability();
      }
    } catch {}
  },

  setLocation: async (state, district, isManual = true, extra): Promise<boolean> => {
    const sanitizedDistrict = district || extra?.city || '';
    const sanitizedState = state || '';
    const sanitizedLocality = extra?.locality || '';
    const sanitizedPostal = extra?.postalCode || '';
    const sanitizedLat = extra?.latitude;
    const sanitizedLng = extra?.longitude;

    set({
      selectedState: sanitizedState,
      selectedDistrict: sanitizedDistrict,
      selectedTown: extra?.town || '',
      selectedLocality: sanitizedLocality,
      selectedPostalCode: sanitizedPostal,
      selectedLatitude: sanitizedLat,
      selectedLongitude: sanitizedLng,
      selectedPlaceId: extra?.placeId,
      formattedAddress: extra?.formattedAddress,
      isManualSelection: isManual,
      isCheckingServiceability: true,
    });

    let serviceable = false;
    let details: ServiceabilityDetails | null = null;
    let checkOk = false;

    try {
      if (sanitizedState || sanitizedDistrict || sanitizedLocality || sanitizedPostal || sanitizedLat !== undefined) {
        const params = new URLSearchParams();
        if (sanitizedState) params.set('state', sanitizedState);
        if (sanitizedDistrict) params.set('district', sanitizedDistrict);
        if (extra?.town) params.set('town', extra.town);
        if (sanitizedLocality) params.set('locality', sanitizedLocality);
        if (sanitizedPostal) params.set('postalCode', sanitizedPostal);
        if (extra?.placeId) params.set('placeId', extra.placeId);
        if (extra?.formattedAddress) params.set('formattedAddress', extra.formattedAddress);
        if (sanitizedLat !== undefined && sanitizedLng !== undefined) {
          params.set('lat', String(sanitizedLat));
          params.set('lng', String(sanitizedLng));
        }
        if (extra?.accuracyMeters !== null && extra?.accuracyMeters !== undefined) {
          params.set('accuracyMeters', String(Math.round(extra.accuracyMeters)));
        }
        const locSrc = extra?.locationSource || (extra?.placeId ? 'GOOGLE_PLACES' : sanitizedLat !== undefined ? 'MAP_PIN_SELECTED' : 'MANUALLY_ENTERED');
        params.set('locationSource', locSrc);
        params.set('role', 'SELLER');
        params.set('userRole', 'SELLER');
        params.set('source', 'SELLER_MOBILE');

        const res = await axiosInstance.get(
          `/api/serviceability/check?${params.toString()}`,
          { headers: { 'Cache-Control': 'no-cache' } }
        );
        details = res.data;
        serviceable = Boolean(details?.serviceable ?? (details as any)?.isServiceable);
        checkOk = true;
      }
    } catch (err) {
      console.warn('Failed to verify seller serviceability:', err);
    }

    const nextStatus = checkOk ? normalizeStatus(details?.status, serviceable) : 'LOCATION_VERIFICATION_REQUIRED';
    const finalState = details?.state || sanitizedState;
    const finalDistrict = details?.district || sanitizedDistrict;
    const finalTown = details?.town || extra?.town || '';
    const finalLocality = details?.locality || details?.matchedServiceArea?.locality || sanitizedLocality;
    const finalPostal = details?.postalCode || details?.pincode || sanitizedPostal;
    const finalFormatted = details?.resolvedAddress?.formattedAddress || extra?.formattedAddress;

    set({
      isServiceable: serviceable,
      availabilityStatus: nextStatus,
      serviceabilityDetails: details,
      selectedState: finalState,
      selectedDistrict: finalDistrict,
      selectedTown: finalTown,
      selectedLocality: finalLocality,
      selectedPostalCode: finalPostal,
      formattedAddress: finalFormatted,
      configurationVersion: details?.configurationVersion ?? get().configurationVersion,
      isCheckingServiceability: false,
    });

    try {
      await AsyncStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          state: finalState,
          district: finalDistrict,
          town: finalTown,
          locality: finalLocality,
          postalCode: finalPostal,
          latitude: sanitizedLat,
          longitude: sanitizedLng,
          placeId: extra?.placeId,
          formattedAddress: finalFormatted,
          isManual,
          configurationVersion: details?.configurationVersion ?? get().configurationVersion,
        })
      );
      await AsyncStorage.setItem(IS_MANUAL_KEY, isManual ? 'true' : 'false');
    } catch {}

    if (!serviceable && nextStatus !== 'LOCATION_REQUIRED' && nextStatus !== 'LOCATION_VERIFICATION_REQUIRED') {
      set({
        comingSoonOpen: true,
        comingSoonState: finalState,
        comingSoonDistrict: finalDistrict,
      });
    }

    return serviceable;
  },

  detectLocation: async (force = false) => {
    try {
      const isManual = await AsyncStorage.getItem(IS_MANUAL_KEY);
      if (isManual === 'true' && !force) {
        await get().checkLocationServiceability();
        return;
      }

      if (force) {
        await AsyncStorage.removeItem(PERMISSION_DENIED_KEY).catch(() => {});
        set({ locationPermissionDenied: false, locationError: null });
      }

      set({ isDetectingLocation: true, locationError: null });

      const existing = await Location.getForegroundPermissionsAsync();
      let status = existing.status;

      if (status !== 'granted') {
        const requested = await Location.requestForegroundPermissionsAsync();
        status = requested.status;
        await AsyncStorage.setItem(PERMISSION_ASKED_KEY, 'true');
      }

      if (status !== 'granted') {
        set({
          locationPermissionDenied: true,
          locationError: 'Location permission was denied. Enable GPS access or select your shop location manually.',
          isDetectingLocation: false,
        });
        await AsyncStorage.setItem(PERMISSION_DENIED_KEY, 'true');
        await get().checkLocationServiceability();
        return;
      }

      let bestPos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });

      if (bestPos.timestamp && Date.now() - bestPos.timestamp > 60_000) {
        bestPos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
      }

      if (bestPos.timestamp && Date.now() - bestPos.timestamp > 60_000) {
        set({
          isDetectingLocation: false,
          availabilityStatus: 'LOCATION_VERIFICATION_REQUIRED',
          locationError: 'GPS reading was outdated. Please retry or select your shop location manually.',
        });
        await get().checkLocationServiceability();
        return;
      }

      const initialAcc =
        typeof bestPos.coords.accuracy === 'number' && Number.isFinite(bestPos.coords.accuracy)
          ? bestPos.coords.accuracy
          : null;
      if (initialAcc === null || initialAcc > 25) {
        try {
          const secondPos = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.BestForNavigation,
          });
          const secondAcc =
            typeof secondPos.coords.accuracy === 'number' && Number.isFinite(secondPos.coords.accuracy)
              ? secondPos.coords.accuracy
              : null;
          if (
            (!secondPos.timestamp || Date.now() - secondPos.timestamp <= 60_000) &&
            (secondAcc !== null && (initialAcc === null || secondAcc < initialAcc))
          ) {
            bestPos = secondPos;
          }
        } catch {
          // Keep initial valid fix
        }
      }

      const measuredAcc =
        typeof bestPos.coords.accuracy === 'number' && Number.isFinite(bestPos.coords.accuracy)
          ? Math.round(bestPos.coords.accuracy)
          : null;
      const timestampIso = bestPos.timestamp ? new Date(bestPos.timestamp).toISOString() : new Date().toISOString();

      const res = await axiosInstance.post('/api/locations/resolve', {
        latitude: bestPos.coords.latitude,
        longitude: bestPos.coords.longitude,
        accuracyMeters: measuredAcc,
        locationSource: 'DEVICE_GPS',
        timestamp: timestampIso,
        role: 'SELLER',
        userRole: 'SELLER',
        source: 'SELLER_MOBILE',
      });

      const data = res.data;
      const resolved = data?.resolvedLocation || data?.place;
      const serviceability = data?.serviceability;
      if (data && (resolved || serviceability?.district || serviceability?.matchedServiceArea)) {
        const district = serviceability?.district || resolved?.district || resolved?.city || '';
        const state = serviceability?.state || resolved?.state || '';
        const locality = serviceability?.locality || resolved?.locality || resolved?.sublocality || resolved?.area || resolved?.serviceArea || '';
        const postalCode = serviceability?.postalCode || resolved?.postalCode || resolved?.pincode || '';
        const serviceable = serviceability ? Boolean(serviceability.serviceable ?? serviceability.isServiceable) : false;
        const nextStatus = normalizeStatus(serviceability?.status, serviceable);

        set({
          selectedState: state,
          selectedDistrict: district,
          selectedTown: serviceability?.town || resolved?.town || '',
          selectedLocality: locality,
          selectedPostalCode: postalCode,
          selectedLatitude: bestPos.coords.latitude,
          selectedLongitude: bestPos.coords.longitude,
          accuracyMeters: measuredAcc,
          locationSource: 'DEVICE_GPS',
          locationError: null,
          selectedPlaceId: resolved?.placeId,
          formattedAddress: resolved?.formattedAddress,
          isServiceable: serviceable,
          availabilityStatus: nextStatus,
          configurationVersion: serviceability?.configurationVersion ?? get().configurationVersion,
          serviceabilityDetails: serviceability || null,
          isDetectingLocation: false,
          isManualSelection: false,
        });

        await AsyncStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            state,
            district,
            town: serviceability?.town || resolved?.town || '',
            locality,
            postalCode,
            latitude: bestPos.coords.latitude,
            longitude: bestPos.coords.longitude,
            accuracyMeters: measuredAcc,
            locationSource: 'DEVICE_GPS',
            placeId: resolved?.placeId,
            formattedAddress: resolved?.formattedAddress,
            isManual: false,
            configurationVersion: serviceability?.configurationVersion ?? null,
          })
        );
        await AsyncStorage.setItem(IS_MANUAL_KEY, 'false');

        if (!serviceable && nextStatus !== 'LOCATION_REQUIRED' && nextStatus !== 'LOCATION_VERIFICATION_REQUIRED') {
          set({
            comingSoonOpen: true,
            comingSoonState: state,
            comingSoonDistrict: district,
          });
        }
      } else {
        set({
          isDetectingLocation: false,
          isServiceable: false,
          availabilityStatus: 'LOCATION_VERIFICATION_REQUIRED',
        });
      }
    } catch (err) {
      console.warn('Native seller location detection error:', err);
    } finally {
      set({ isDetectingLocation: false });
    }
  },

  initLocationFromStorage: async () => {
    try {
      const stored = await AsyncStorage.getItem(STORAGE_KEY);
      const isDenied = (await AsyncStorage.getItem(PERMISSION_DENIED_KEY)) === 'true';

      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed.state || parsed.district || parsed.locality || parsed.postalCode || parsed.latitude !== undefined) {
          set({
            selectedState: parsed.state || '',
            selectedDistrict: parsed.district || '',
            selectedTown: parsed.town || '',
            selectedLocality: parsed.locality || '',
            selectedPostalCode: parsed.postalCode || '',
            selectedLatitude: parsed.latitude,
            selectedLongitude: parsed.longitude,
            selectedPlaceId: parsed.placeId,
            configurationVersion: parsed.configurationVersion ?? null,
            formattedAddress: parsed.formattedAddress,
            isManualSelection: Boolean(parsed.isManual),
            locationPermissionDenied: isDenied,
          });

          const serviceable = await get().checkLocationServiceability(parsed.state, parsed.district, {
            town: parsed.town,
            locality: parsed.locality,
            postalCode: parsed.postalCode,
            latitude: parsed.latitude,
            longitude: parsed.longitude,
            placeId: parsed.placeId,
          });
          const status = get().availabilityStatus;
          if (!serviceable && status !== 'LOCATION_REQUIRED' && status !== 'LOCATION_VERIFICATION_REQUIRED') {
            set({
              comingSoonOpen: true,
              comingSoonState: parsed.state || '',
              comingSoonDistrict: parsed.district || '',
            });
          }
          return;
        }
      }

      const asked = await AsyncStorage.getItem(PERMISSION_ASKED_KEY);
      if (!asked) {
        await get().detectLocation(false);
      } else {
        await get().checkLocationServiceability();
      }
    } catch {
      await get().checkLocationServiceability();
    }
  },
}));
