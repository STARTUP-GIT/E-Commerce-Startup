import React, { createContext, useContext, useEffect, useState, useCallback, useRef } from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { STORAGE_KEYS } from '../services/api.service';
import { locationService, StateInfo } from '../services/location.service';

const PERMISSION_ASKED_KEY = 'atlasbasket_location_permission_asked';
const PERMISSION_DENIED_KEY = 'atlasbasket_location_permission_denied';
const IS_MANUAL_KEY = 'atlasbasket_location_is_manual';
const EXTRA_META_KEY = 'atlasbasket_location_extra';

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

export interface ServiceabilityInfo {
  isServiceable?: boolean;
  serviceable?: boolean;
  status?: string;
  reason?: string;
  message?: string;
  expectedLaunchDate?: string | null;
  comingSoonMessage?: string | null;
  launchAnnouncement?: string | null;
  bannerUrl?: string | null;
  allowBrowsing?: boolean;
  allowOrdering?: boolean;
  noticeMessage?: string | null;
  configurationVersion?: number;
  boundaryDistanceMeters?: number | null;
  uncertaintyRadiusMeters?: number | null;
  matchedServiceArea?: { id: string; name: string; locality?: string | null } | null;
  resolvedAddress?: { formattedAddress?: string; locality?: string; district?: string; state?: string; pincode?: string } | null;
}

export interface LocationExtraMeta {
  city?: string;
  town?: string;
  serviceArea?: string;
  locality?: string;
  postalCode?: string;
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number | null;
  locationSource?: string;
  formattedAddress?: string;
  placeId?: string;
  configurationVersion?: number;
}

interface CheckResult {
  serviceable: boolean;
  status: AvailabilityStatus;
  state: string;
  district: string;
}

interface LocationContextValue {
  selectedAddressId: string | null;
  selectedState: string;
  selectedDistrict: string;
  selectedLocality?: string;
  selectedPostalCode?: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  accuracyMeters: number | null;
  locationSource?: string;
  locationError: string | null;
  formattedAddress?: string;
  isServiceable: boolean;
  availabilityStatus: AvailabilityStatus;
  configurationVersion: number | null;
  isCheckingLocation: boolean;
  serviceabilityDetails: ServiceabilityInfo | null;
  locationPermissionDenied: boolean;
  setLocation: (addressId: string | null, state: string, district: string, isManual?: boolean, extra?: LocationExtraMeta) => Promise<boolean>;
  confirmPinLocation: (latitude: number, longitude: number) => Promise<boolean>;
  detectLocation: (force?: boolean) => Promise<boolean>;
  checkServiceability: (state?: string, district?: string, extra?: LocationExtraMeta) => Promise<boolean>;
  addressSelectorOpen: boolean;
  setAddressSelectorOpen: (open: boolean) => void;
  comingSoonOpen: boolean;
  comingSoonState: string;
  comingSoonDistrict?: string;
  setComingSoon: (open: boolean, stateName?: string, districtName?: string) => void;
  activeStates: StateInfo[];
  allStates: StateInfo[];
  districtRequired: boolean;
}

const LocationContext = createContext<LocationContextValue>({
  selectedAddressId: null,
  selectedState: '',
  selectedDistrict: '',
  selectedLocality: undefined,
  selectedPostalCode: undefined,
  selectedLatitude: undefined,
  selectedLongitude: undefined,
  accuracyMeters: null,
  locationSource: undefined,
  locationError: null,
  formattedAddress: undefined,
  isServiceable: false,
  availabilityStatus: 'LOCATION_REQUIRED',
  configurationVersion: null,
  isCheckingLocation: false,
  serviceabilityDetails: null,
  locationPermissionDenied: false,
  setLocation: async () => false,
  confirmPinLocation: async () => false,
  detectLocation: async () => false,
  checkServiceability: async () => false,
  addressSelectorOpen: false,
  setAddressSelectorOpen: () => {},
  comingSoonOpen: false,
  comingSoonState: '',
  setComingSoon: () => {},
  activeStates: [],
  allStates: [],
  districtRequired: true,
});

function normalizeAvailabilityStatus(raw?: string, serviceable?: boolean): AvailabilityStatus {
  if (
    raw === 'AVAILABLE' ||
    raw === 'DISABLED' ||
    raw === 'UNCONFIGURED' ||
    raw === 'COMING_SOON' ||
    raw === 'LOCATION_REQUIRED' ||
    raw === 'LOCATION_UNAVAILABLE' ||
    raw === 'LOCATION_VERIFICATION_REQUIRED' ||
    raw === 'ADDRESS_RESOLUTION_FAILED' ||
    raw === 'SERVICEABILITY_CHECK_FAILED'
  ) {
    return raw;
  }
  return serviceable ? 'AVAILABLE' : 'UNCONFIGURED';
}

/**
 * Bounded high-accuracy watchPositionAsync acquisition for iOS & Android.
 * Rejects stale fixes (>60s old) and refines coarse readings within a 3.5s settle window.
 */
async function acquireBestMobileFix(options?: {
  timeoutMs?: number;
  settleWindowMs?: number;
  targetAccuracyMeters?: number;
}): Promise<Location.LocationObject | null> {
  const timeoutMs = options?.timeoutMs ?? 12000;
  const settleWindowMs = options?.settleWindowMs ?? 3500;
  const targetAcc = options?.targetAccuracyMeters ?? 25;

  return new Promise(async (resolve) => {
    const samples: Location.LocationObject[] = [];
    let settled = false;
    let subscription: Location.LocationSubscription | null = null;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (subscription) {
        try {
          subscription.remove();
        } catch {}
        subscription = null;
      }
      if (overallTimer) clearTimeout(overallTimer);
      if (settleTimer) clearTimeout(settleTimer);
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (samples.length === 0) {
        resolve(null);
        return;
      }
      const best = [...samples].sort((a, b) => {
        const accA = a.coords.accuracy ?? Number.MAX_SAFE_INTEGER;
        const accB = b.coords.accuracy ?? Number.MAX_SAFE_INTEGER;
        if (Math.abs(accA - accB) > 5) return accA - accB;
        return (b.timestamp || 0) - (a.timestamp || 0);
      })[0];
      resolve(best);
    };

    overallTimer = setTimeout(finish, timeoutMs);

    try {
      subscription = await Location.watchPositionAsync(
        {
          accuracy: Location.Accuracy.BestForNavigation,
          timeInterval: 800,
          distanceInterval: 1,
        },
        (pos) => {
          if (settled) return;
          if (pos.timestamp && Date.now() - pos.timestamp > 60_000) return;
          const { latitude, longitude, accuracy } = pos.coords;
          if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || (latitude === 0 && longitude === 0)) return;
          samples.push(pos);
          if (typeof accuracy === 'number' && accuracy <= targetAcc) {
            finish();
            return;
          }
          if (!settleTimer) {
            settleTimer = setTimeout(finish, settleWindowMs);
          }
        }
      );
    } catch {
      try {
        const single = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        if (!single.timestamp || Date.now() - single.timestamp <= 60_000) {
          samples.push(single);
        }
      } catch {}
      finish();
    }
  });
}

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [selectedLocality, setSelectedLocality] = useState<string | undefined>(undefined);
  const [selectedPostalCode, setSelectedPostalCode] = useState<string | undefined>(undefined);
  const [formattedAddress, setFormattedAddress] = useState<string | undefined>(undefined);
  const [extraMeta, setExtraMeta] = useState<LocationExtraMeta>({});
  const [locationError, setLocationError] = useState<string | null>(null);

  const selectedStateRef = useRef(selectedState);
  const selectedDistrictRef = useRef(selectedDistrict);
  const extraMetaRef = useRef(extraMeta);
  selectedStateRef.current = selectedState;
  selectedDistrictRef.current = selectedDistrict;
  extraMetaRef.current = extraMeta;

  const configVersionRef = useRef<number | null>(null);
  const [configurationVersion, setConfigurationVersion] = useState<number | null>(null);
  const [isServiceable, setIsServiceable] = useState<boolean>(false);
  const [availabilityStatus, setAvailabilityStatus] = useState<AvailabilityStatus>('LOCATION_REQUIRED');
  const [isCheckingLocation, setIsCheckingLocation] = useState<boolean>(false);
  const [serviceabilityDetails, setServiceabilityDetails] = useState<ServiceabilityInfo | null>(null);
  const [locationPermissionDenied, setLocationPermissionDenied] = useState<boolean>(false);

  const [addressSelectorOpen, setAddressSelectorOpen] = useState(false);
  const [comingSoonOpen, setComingSoonOpen] = useState(false);
  const [comingSoonState, setComingSoonState] = useState('');
  const [comingSoonDistrict, setComingSoonDistrict] = useState<string | undefined>(undefined);
  const [activeStates, setActiveStates] = useState<StateInfo[]>([]);
  const [allStates, setAllStates] = useState<StateInfo[]>([]);
  const [districtRequired, setDistrictRequired] = useState(true);

  const runServiceabilityInternal = useCallback(async (
    state?: string,
    district?: string,
    extra?: LocationExtraMeta
  ): Promise<CheckResult> => {
    const targetState = state ?? selectedStateRef.current;
    const targetDistrict = district ?? selectedDistrictRef.current;
    const meta = extra ?? extraMetaRef.current;

    if (!targetState && !targetDistrict && !meta?.locality && !meta?.postalCode && meta?.latitude === undefined) {
      setIsServiceable(false);
      setAvailabilityStatus('LOCATION_REQUIRED');
      setServiceabilityDetails(null);
      return { serviceable: false, status: 'LOCATION_REQUIRED', state: '', district: '' };
    }

    setIsCheckingLocation(true);
    try {
      const data = await locationService.checkServiceability(targetState, targetDistrict, undefined, meta);
      const serviceable = Boolean(data.serviceable ?? data.isServiceable);
      const nextStatus = normalizeAvailabilityStatus(data.status, serviceable);

      const finalState = data.state || targetState || '';
      const finalDistrict = data.district || targetDistrict || '';

      setIsServiceable(serviceable);
      setAvailabilityStatus(nextStatus);
      setServiceabilityDetails(data);
      setLocationError(null);
      if (data.configurationVersion) {
        const ver = Number(data.configurationVersion);
        configVersionRef.current = ver;
        setConfigurationVersion(ver);
      }
      if (finalState) setSelectedState(finalState);
      if (finalDistrict) setSelectedDistrict(finalDistrict);
      const resolvedLocality = data.locality || data.matchedServiceArea?.locality || data.serviceArea || meta?.locality;
      const resolvedPostal = data.postalCode || data.pincode || meta?.postalCode;
      const resolvedFormatted = data.resolvedAddress?.formattedAddress || meta?.formattedAddress;
      if (resolvedLocality) setSelectedLocality(resolvedLocality);
      if (resolvedPostal) setSelectedPostalCode(resolvedPostal);
      if (resolvedFormatted) setFormattedAddress(resolvedFormatted);

      const updatedMeta: LocationExtraMeta = {
        ...meta,
        city: data.town || meta?.city,
        locality: resolvedLocality,
        postalCode: resolvedPostal,
        formattedAddress: resolvedFormatted,
        configurationVersion: data.configurationVersion ?? meta?.configurationVersion,
      };
      setExtraMeta(updatedMeta);
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_STATE, finalState);
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_DISTRICT, finalDistrict);
      await AsyncStorage.setItem(EXTRA_META_KEY, JSON.stringify(updatedMeta));

      setIsCheckingLocation(false);
      return { serviceable, status: nextStatus, state: finalState, district: finalDistrict };
    } catch {
      setAvailabilityStatus('SERVICEABILITY_CHECK_FAILED');
      setIsServiceable(false);
      setIsCheckingLocation(false);
      return { serviceable: false, status: 'SERVICEABILITY_CHECK_FAILED', state: targetState || '', district: targetDistrict || '' };
    }
  }, []);

  const checkServiceability = useCallback(async (
    state?: string,
    district?: string,
    extra?: LocationExtraMeta
  ): Promise<boolean> => {
    const res = await runServiceabilityInternal(state, district, extra);
    return res.serviceable;
  }, [runServiceabilityInternal]);

  const setLocation = useCallback(async (
    addressId: string | null,
    state: string,
    district: string,
    isManual = true,
    extra?: LocationExtraMeta
  ): Promise<boolean> => {
    setSelectedAddressId(addressId);
    setSelectedState(state);
    setSelectedDistrict(district);
    setLocationError(null);
    if (extra) {
      setExtraMeta(extra);
      setSelectedLocality(extra.locality || extra.serviceArea);
      setSelectedPostalCode(extra.postalCode);
      setFormattedAddress(extra.formattedAddress);
    } else {
      setExtraMeta({});
      setSelectedLocality(undefined);
      setSelectedPostalCode(undefined);
      setFormattedAddress(undefined);
    }

    try {
      if (addressId) {
        await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_ADDRESS_ID, addressId);
      } else {
        await AsyncStorage.removeItem(STORAGE_KEYS.LOCATION_ADDRESS_ID);
      }
      await AsyncStorage.setItem(IS_MANUAL_KEY, isManual ? 'true' : 'false');
    } catch {}

    const checkRes = await runServiceabilityInternal(state, district, extra);
    if (!checkRes.serviceable && (checkRes.status === 'DISABLED' || checkRes.status === 'UNCONFIGURED' || checkRes.status === 'COMING_SOON')) {
      setComingSoonOpen(true);
      setComingSoonState(checkRes.state);
      setComingSoonDistrict(checkRes.district);
    } else if (!checkRes.serviceable && checkRes.status !== 'SERVICEABILITY_CHECK_FAILED') {
      setAddressSelectorOpen(true);
    }
    return checkRes.serviceable;
  }, [runServiceabilityInternal]);

  const confirmPinLocation = useCallback(async (latitude: number, longitude: number): Promise<boolean> => {
    setIsCheckingLocation(true);
    setLocationError(null);
    try {
      const res = await locationService.resolveCoordinates(latitude, longitude, {
        accuracyMeters: extraMetaRef.current?.accuracyMeters ?? null,
        locationSource: 'MAP_PIN_SELECTED',
        timestamp: new Date().toISOString(),
      });
      const resolved = res?.resolvedLocation || res?.place || {};
      const stateVal = res?.serviceability?.state || resolved.state || '';
      const distVal = res?.serviceability?.district || resolved.district || resolved.city || '';
      return await setLocation(null, stateVal, distVal, true, {
        city: resolved.city,
        town: res?.serviceability?.town || resolved.town,
        locality: res?.serviceability?.locality || resolved.locality || resolved.area || '',
        postalCode: res?.serviceability?.postalCode || resolved.postalCode || '',
        latitude,
        longitude,
        accuracyMeters: extraMetaRef.current?.accuracyMeters ?? null,
        locationSource: 'MAP_PIN_SELECTED',
        formattedAddress: resolved.formattedAddress,
        placeId: resolved.placeId,
        configurationVersion: res?.serviceability?.configurationVersion,
      });
    } catch {
      setLocationError('Unable to confirm pin right now. Please check your connection.');
      return false;
    } finally {
      setIsCheckingLocation(false);
    }
  }, [setLocation]);

  const detectLocation = useCallback(async (force = false): Promise<boolean> => {
    try {
      const isManual = await AsyncStorage.getItem(IS_MANUAL_KEY);
      if (isManual === 'true' && !force) {
        return await checkServiceability();
      }

      setIsCheckingLocation(true);
      setLocationError(null);

      const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!servicesEnabled) {
        setAvailabilityStatus('LOCATION_UNAVAILABLE');
        setLocationError('Device location services (GPS) are turned off. Enable GPS or search your address.');
        setAddressSelectorOpen(true);
        return false;
      }

      const existing = await Location.getForegroundPermissionsAsync();
      let status = existing.status;

      if (status !== 'granted') {
        const requested = await Location.requestForegroundPermissionsAsync();
        status = requested.status;
        await AsyncStorage.setItem(PERMISSION_ASKED_KEY, 'true');
      }

      if (status !== 'granted') {
        setLocationPermissionDenied(true);
        setAvailabilityStatus('LOCATION_UNAVAILABLE');
        setLocationError('Location permission denied. Enable location access in settings or search manually.');
        await AsyncStorage.setItem(PERMISSION_DENIED_KEY, 'true');
        setAddressSelectorOpen(true);
        return false;
      }

      if (force) {
        await AsyncStorage.removeItem(PERMISSION_DENIED_KEY).catch(() => {});
        setLocationPermissionDenied(false);
      }

      const bestPos = await acquireBestMobileFix({
        timeoutMs: 12000,
        settleWindowMs: 3500,
        targetAccuracyMeters: 25,
      });

      if (!bestPos) {
        setAvailabilityStatus('LOCATION_UNAVAILABLE');
        setLocationError('Could not obtain a fresh GPS reading. Retry outdoors or search your address.');
        setAddressSelectorOpen(true);
        return false;
      }

      const measuredAcc =
        typeof bestPos.coords.accuracy === 'number' && Number.isFinite(bestPos.coords.accuracy)
          ? Math.round(bestPos.coords.accuracy)
          : null;
      const timestampIso = bestPos.timestamp ? new Date(bestPos.timestamp).toISOString() : new Date().toISOString();

      const res = await locationService.resolveCoordinates(
        bestPos.coords.latitude,
        bestPos.coords.longitude,
        {
          accuracyMeters: measuredAcc,
          locationSource: 'DEVICE_GPS',
          timestamp: timestampIso,
        }
      );

      const resolved = res?.resolvedLocation || res?.place;
      const svc = res?.serviceability;
      if (res && (resolved || svc)) {
        const district = svc?.district || resolved?.district || resolved?.city || '';
        const state = svc?.state || resolved?.state || '';
        const serviceable = svc ? Boolean(svc.serviceable ?? svc.isServiceable) : false;
        const nextStatus = normalizeAvailabilityStatus(svc?.status, serviceable);

        const resolvedMeta: LocationExtraMeta = {
          city: resolved?.city,
          town: svc?.town || resolved?.town,
          locality: svc?.locality || resolved?.locality || resolved?.sublocality || resolved?.serviceArea || resolved?.area,
          postalCode: svc?.postalCode || resolved?.postalCode || resolved?.pincode,
          latitude: bestPos.coords.latitude,
          longitude: bestPos.coords.longitude,
          accuracyMeters: measuredAcc,
          locationSource: 'DEVICE_GPS',
          formattedAddress: resolved?.formattedAddress,
          placeId: resolved?.placeId,
          configurationVersion: svc?.configurationVersion,
        };

        setSelectedAddressId(null);
        await AsyncStorage.removeItem(STORAGE_KEYS.LOCATION_ADDRESS_ID).catch(() => {});

        setSelectedState(state);
        setSelectedDistrict(district);
        setExtraMeta(resolvedMeta);
        setSelectedLocality(resolvedMeta.locality);
        setSelectedPostalCode(resolvedMeta.postalCode);
        setFormattedAddress(resolved?.formattedAddress);
        setIsServiceable(serviceable);
        setAvailabilityStatus(nextStatus);
        setServiceabilityDetails(svc || null);
        if (svc?.configurationVersion) {
          const ver = Number(svc.configurationVersion);
          configVersionRef.current = ver;
          setConfigurationVersion(ver);
        }

        await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_STATE, state);
        await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_DISTRICT, district);
        await AsyncStorage.setItem(EXTRA_META_KEY, JSON.stringify(resolvedMeta));
        await AsyncStorage.setItem(IS_MANUAL_KEY, 'false');

        if (!serviceable && (nextStatus === 'DISABLED' || nextStatus === 'UNCONFIGURED' || nextStatus === 'COMING_SOON')) {
          setComingSoonOpen(true);
          setComingSoonState(state);
          setComingSoonDistrict(district);
        } else if (!serviceable) {
          setAddressSelectorOpen(true);
        }
        return serviceable;
      }

      setAvailabilityStatus('LOCATION_VERIFICATION_REQUIRED');
      setAddressSelectorOpen(true);
      return false;
    } catch {
      setAvailabilityStatus('LOCATION_UNAVAILABLE');
      setLocationError('Unable to detect your current location. Please search or confirm pin manually.');
      setAddressSelectorOpen(true);
      return false;
    } finally {
      setIsCheckingLocation(false);
    }
  }, [checkServiceability]);

  // Run initialization strictly ONCE on mount
  useEffect(() => {
    let mounted = true;
    const initLocation = async () => {
      try {
        const storedState = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_STATE);
        const storedDistrict = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_DISTRICT);
        const storedAddrId = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_ADDRESS_ID);
        const storedExtraRaw = await AsyncStorage.getItem(EXTRA_META_KEY);
        const parsedExtra: LocationExtraMeta = storedExtraRaw ? JSON.parse(storedExtraRaw) : {};
        const permissionDenied = (await AsyncStorage.getItem(PERMISSION_DENIED_KEY)) === 'true';

        if (!mounted) return;
        setLocationPermissionDenied(permissionDenied);

        const config = await locationService.getStates();
        if (!mounted) return;
        setActiveStates(config.states.filter((s) => s.isEnabled));
        setAllStates(config.allStates);
        setDistrictRequired(config.districtRequired);

        if (storedDistrict || parsedExtra?.locality || parsedExtra?.postalCode || parsedExtra?.latitude !== undefined) {
          setSelectedState(storedState || '');
          setSelectedDistrict(storedDistrict || '');
          setExtraMeta(parsedExtra);
          if (parsedExtra.locality) setSelectedLocality(parsedExtra.locality);
          if (parsedExtra.postalCode) setSelectedPostalCode(parsedExtra.postalCode);
          if (parsedExtra.formattedAddress) setFormattedAddress(parsedExtra.formattedAddress);
          if (parsedExtra.configurationVersion) {
            configVersionRef.current = Number(parsedExtra.configurationVersion);
            setConfigurationVersion(Number(parsedExtra.configurationVersion));
          }
          if (storedAddrId) setSelectedAddressId(storedAddrId);

          const checkRes = await runServiceabilityInternal(storedState || '', storedDistrict || '', parsedExtra);
          if (!mounted) return;
          if (!checkRes.serviceable) {
            if (checkRes.status === 'DISABLED' || checkRes.status === 'UNCONFIGURED' || checkRes.status === 'COMING_SOON') {
              setComingSoonOpen(true);
              setComingSoonState(checkRes.state || storedState || '');
              setComingSoonDistrict(checkRes.district || storedDistrict || '');
            } else if (checkRes.status === 'LOCATION_VERIFICATION_REQUIRED') {
              setAddressSelectorOpen(true);
            }
          }
        } else {
          const asked = await AsyncStorage.getItem(PERMISSION_ASKED_KEY);
          if (!asked && !permissionDenied) {
            await detectLocation(false);
          } else {
            setAddressSelectorOpen(true);
          }
        }
      } catch {
        if (mounted) setAddressSelectorOpen(true);
      }
    };

    initLocation();
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setComingSoon = (open: boolean, stateName: string = '', districtName?: string) => {
    setComingSoonOpen(open);
    setComingSoonState(stateName);
    setComingSoonDistrict(districtName);
  };

  // Revalidate on app foreground if admin location config version changed
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'active' && (selectedDistrictRef.current || extraMetaRef.current?.postalCode || extraMetaRef.current?.latitude !== undefined)) {
        const latestVer = await locationService.getConfigVersion();
        if (latestVer && configVersionRef.current !== latestVer) {
          await checkServiceability();
        }
      }
    });
    return () => sub.remove();
  }, [checkServiceability]);

  return (
    <LocationContext.Provider
      value={{
        selectedAddressId,
        selectedState,
        selectedDistrict,
        selectedLocality,
        selectedPostalCode,
        selectedLatitude: extraMeta?.latitude,
        selectedLongitude: extraMeta?.longitude,
        accuracyMeters: extraMeta?.accuracyMeters ?? null,
        locationSource: extraMeta?.locationSource,
        locationError,
        formattedAddress,
        isServiceable,
        availabilityStatus,
        configurationVersion,
        isCheckingLocation,
        serviceabilityDetails,
        locationPermissionDenied,
        setLocation,
        confirmPinLocation,
        detectLocation,
        checkServiceability,
        addressSelectorOpen,
        setAddressSelectorOpen,
        comingSoonOpen,
        comingSoonState,
        comingSoonDistrict,
        setComingSoon,
        activeStates,
        allStates,
        districtRequired,
      }}
    >
      {children}
    </LocationContext.Provider>
  );
};

export const useLocation = () => useContext(LocationContext);
