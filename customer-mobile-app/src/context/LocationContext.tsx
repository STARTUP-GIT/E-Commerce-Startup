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
  expectedLaunchDate?: string | null;
  comingSoonMessage?: string | null;
  launchAnnouncement?: string | null;
  bannerUrl?: string | null;
  allowBrowsing?: boolean;
  allowOrdering?: boolean;
  noticeMessage?: string | null;
  configurationVersion?: number;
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

interface LocationContextValue {
  selectedAddressId: string | null;
  selectedState: string;
  selectedDistrict: string;
  selectedLocality?: string;
  selectedPostalCode?: string;
  selectedLatitude?: number;
  selectedLongitude?: number;
  formattedAddress?: string;
  isServiceable: boolean;
  availabilityStatus: AvailabilityStatus;
  configurationVersion: number | null;
  isCheckingLocation: boolean;
  serviceabilityDetails: ServiceabilityInfo | null;
  locationPermissionDenied: boolean;
  setLocation: (addressId: string | null, state: string, district: string, isManual?: boolean, extra?: LocationExtraMeta) => Promise<boolean>;
  detectLocation: (force?: boolean) => Promise<void>;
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
  formattedAddress: undefined,
  isServiceable: false,
  availabilityStatus: 'LOCATION_REQUIRED',
  configurationVersion: null,
  isCheckingLocation: false,
  serviceabilityDetails: null,
  locationPermissionDenied: false,
  setLocation: async () => false,
  detectLocation: async () => {},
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

export const LocationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [selectedAddressId, setSelectedAddressId] = useState<string | null>(null);
  const [selectedState, setSelectedState] = useState<string>('');
  const [selectedDistrict, setSelectedDistrict] = useState<string>('');
  const [selectedLocality, setSelectedLocality] = useState<string | undefined>(undefined);
  const [selectedPostalCode, setSelectedPostalCode] = useState<string | undefined>(undefined);
  const [formattedAddress, setFormattedAddress] = useState<string | undefined>(undefined);
  const [extraMeta, setExtraMeta] = useState<LocationExtraMeta>({});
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

  const checkServiceability = useCallback(async (state?: string, district?: string, extra?: LocationExtraMeta): Promise<boolean> => {
    const targetState = state ?? selectedState;
    const targetDistrict = district ?? selectedDistrict;
    const meta = extra || extraMeta;

    if (!targetState && !targetDistrict && !meta?.locality && !meta?.postalCode && meta?.latitude === undefined) {
      setIsServiceable(false);
      setAvailabilityStatus('LOCATION_REQUIRED');
      setServiceabilityDetails(null);
      return false;
    }

    setIsCheckingLocation(true);
    try {
      const data = await locationService.checkServiceability(targetState, targetDistrict, undefined, meta);
      const serviceable = Boolean(data.serviceable ?? data.isServiceable);
      const nextStatus: AvailabilityStatus =
        data.status === 'AVAILABLE' ||
        data.status === 'DISABLED' ||
        data.status === 'UNCONFIGURED' ||
        data.status === 'COMING_SOON' ||
        data.status === 'LOCATION_REQUIRED' ||
        data.status === 'LOCATION_VERIFICATION_REQUIRED'
          ? data.status
          : serviceable
            ? 'AVAILABLE'
            : 'UNCONFIGURED';

      setIsServiceable(serviceable);
      setAvailabilityStatus(nextStatus);
      setServiceabilityDetails(data);
      if (data.configurationVersion) {
        const ver = Number(data.configurationVersion);
        configVersionRef.current = ver;
        setConfigurationVersion(ver);
      }
      if (data.state) setSelectedState(data.state);
      if (data.district) setSelectedDistrict(data.district);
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
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_STATE, data.state || targetState || '');
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_DISTRICT, data.district || targetDistrict || '');
      await AsyncStorage.setItem(EXTRA_META_KEY, JSON.stringify(updatedMeta));

      setIsCheckingLocation(false);
      return serviceable;
    } catch {
      setAvailabilityStatus('SERVICEABILITY_CHECK_FAILED');
      setIsServiceable(false);
      setIsCheckingLocation(false);
      return false;
    }
  }, [selectedState, selectedDistrict, extraMeta]);

  const setLocation = async (
    addressId: string | null,
    state: string,
    district: string,
    isManual = true,
    extra?: LocationExtraMeta
  ): Promise<boolean> => {
    setSelectedAddressId(addressId);
    setSelectedState(state);
    setSelectedDistrict(district);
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
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_STATE, state);
      await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_DISTRICT, district);
      if (extra) {
        await AsyncStorage.setItem(EXTRA_META_KEY, JSON.stringify(extra));
      } else {
        await AsyncStorage.removeItem(EXTRA_META_KEY);
      }
      await AsyncStorage.setItem(IS_MANUAL_KEY, isManual ? 'true' : 'false');
    } catch {
      // Ignore storage error
    }

    const res = await locationService.checkServiceability(state, district, undefined, extra);
    const serviceable = Boolean(res?.serviceable ?? res?.isServiceable);
    const nextStatus: AvailabilityStatus =
      res?.status === 'AVAILABLE' ||
      res?.status === 'DISABLED' ||
      res?.status === 'UNCONFIGURED' ||
      res?.status === 'COMING_SOON' ||
      res?.status === 'LOCATION_REQUIRED' ||
      res?.status === 'LOCATION_UNAVAILABLE' ||
      res?.status === 'LOCATION_VERIFICATION_REQUIRED' ||
      res?.status === 'ADDRESS_RESOLUTION_FAILED' ||
      res?.status === 'SERVICEABILITY_CHECK_FAILED'
        ? res.status
        : serviceable
          ? 'AVAILABLE'
          : 'SERVICEABILITY_CHECK_FAILED';

    const finalState = res?.state || state;
    const finalDistrict = res?.district || district;
    const finalLocality = res?.locality || res?.matchedServiceArea?.locality || res?.serviceArea || extra?.locality || extra?.serviceArea;
    const finalPostal = res?.postalCode || res?.pincode || extra?.postalCode;
    const finalFormatted = res?.resolvedAddress?.formattedAddress || extra?.formattedAddress;

    setSelectedState(finalState);
    setSelectedDistrict(finalDistrict);
    if (finalLocality) setSelectedLocality(finalLocality);
    if (finalPostal) setSelectedPostalCode(finalPostal);
    if (finalFormatted) setFormattedAddress(finalFormatted);

    setIsServiceable(serviceable);
    setAvailabilityStatus(nextStatus);
    setServiceabilityDetails(res || null);
    if (res?.configurationVersion) {
      const ver = Number(res.configurationVersion);
      configVersionRef.current = ver;
      setConfigurationVersion(ver);
    }
    if (!serviceable && (nextStatus === 'DISABLED' || nextStatus === 'UNCONFIGURED' || nextStatus === 'COMING_SOON')) {
      setComingSoonOpen(true);
      setComingSoonState(finalState);
      setComingSoonDistrict(finalDistrict);
    } else if (!serviceable && nextStatus !== 'SERVICEABILITY_CHECK_FAILED') {
      setAddressSelectorOpen(true);
    }
    return serviceable;
  };

  const detectLocation = useCallback(async (force = false) => {
    try {
      const isManual = await AsyncStorage.getItem(IS_MANUAL_KEY);
      if (isManual === 'true' && !force) {
        await checkServiceability();
        return;
      }

      setIsCheckingLocation(true);

      const servicesEnabled = await Location.hasServicesEnabledAsync().catch(() => true);
      if (!servicesEnabled) {
        setAvailabilityStatus('LOCATION_UNAVAILABLE');
        setIsCheckingLocation(false);
        setAddressSelectorOpen(true);
        return;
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
        await AsyncStorage.setItem(PERMISSION_DENIED_KEY, 'true');
        setIsCheckingLocation(false);
        setAddressSelectorOpen(true);
        return;
      }

      if (force) {
        await AsyncStorage.removeItem(PERMISSION_DENIED_KEY).catch(() => {});
        setLocationPermissionDenied(false);
      }

      // Initial reading + optional short refinement if initial accuracy is coarse (>25m)
      let bestPos = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.BestForNavigation,
      });

      const nowMs = Date.now();
      if (bestPos.timestamp && nowMs - bestPos.timestamp > 60_000) {
        bestPos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.High,
        });
      }

      if (bestPos.timestamp && Date.now() - bestPos.timestamp > 60_000) {
        console.warn('Rejected stale GPS reading in LocationContext');
        setAvailabilityStatus('LOCATION_VERIFICATION_REQUIRED');
        setAddressSelectorOpen(true);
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
          // Keep first valid fix
        }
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
      if (res && resolved && (resolved.district || resolved.city || resolved.locality || resolved.postalCode)) {
        const district = res.serviceability?.district || resolved.district || resolved.city || '';
        const state = res.serviceability?.state || resolved.state || '';
        const serviceable = res.serviceability ? Boolean(res.serviceability.serviceable ?? res.serviceability.isServiceable) : false;
        const nextStatus: AvailabilityStatus =
          res.serviceability?.status || (serviceable ? 'AVAILABLE' : 'UNCONFIGURED');
        const resolvedMeta: LocationExtraMeta = {
          city: resolved.city,
          town: res.serviceability?.town || resolved.town,
          locality: res.serviceability?.locality || resolved.locality || resolved.sublocality || resolved.serviceArea || resolved.area,
          postalCode: res.serviceability?.postalCode || resolved.postalCode || resolved.pincode,
          latitude: bestPos.coords.latitude,
          longitude: bestPos.coords.longitude,
          accuracyMeters: measuredAcc,
          locationSource: 'DEVICE_GPS',
          formattedAddress: resolved.formattedAddress,
          placeId: resolved.placeId,
          configurationVersion: res.serviceability?.configurationVersion,
        };

        setSelectedState(state);
        setSelectedDistrict(district);
        setExtraMeta(resolvedMeta);
        setSelectedLocality(resolvedMeta.locality);
        setSelectedPostalCode(resolvedMeta.postalCode);
        setFormattedAddress(resolved.formattedAddress);
        setIsServiceable(serviceable);
        setAvailabilityStatus(nextStatus);
        setServiceabilityDetails(res.serviceability || null);
        if (res.serviceability?.configurationVersion) {
          const ver = Number(res.serviceability.configurationVersion);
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
      } else {
        // Unresolved: prompt user without falling back to an enabled district
        setAvailabilityStatus('LOCATION_VERIFICATION_REQUIRED');
        setAddressSelectorOpen(true);
      }
    } catch (err) {
      console.warn('Native location detection error:', err);
      setAddressSelectorOpen(true);
    } finally {
      setIsCheckingLocation(false);
    }
  }, [checkServiceability]);

  useEffect(() => {
    const initLocation = async () => {
      try {
        const storedState = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_STATE);
        const storedDistrict = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_DISTRICT);
        const storedAddrId = await AsyncStorage.getItem(STORAGE_KEYS.LOCATION_ADDRESS_ID);
        const storedExtraRaw = await AsyncStorage.getItem(EXTRA_META_KEY);
        const parsedExtra: LocationExtraMeta = storedExtraRaw ? JSON.parse(storedExtraRaw) : {};
        const permissionDenied = (await AsyncStorage.getItem(PERMISSION_DENIED_KEY)) === 'true';

        setLocationPermissionDenied(permissionDenied);

        // Fetch operational states from SSOT
        const config = await locationService.getStates();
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

          // Revalidate current configuration via backend SSOT
          const serviceable = await checkServiceability(storedState || '', storedDistrict || '', parsedExtra);
          if (!serviceable) {
            const curResStatus = serviceabilityDetails?.status;
            if (curResStatus === 'DISABLED' || curResStatus === 'UNCONFIGURED' || curResStatus === 'COMING_SOON') {
              setComingSoonOpen(true);
              setComingSoonState(storedState || '');
              setComingSoonDistrict(storedDistrict || '');
            }
          }
        } else {
          // First launch: request permission if not asked before
          const asked = await AsyncStorage.getItem(PERMISSION_ASKED_KEY);
          if (!asked && !permissionDenied) {
            await detectLocation(false);
          } else {
            setAddressSelectorOpen(true);
          }
        }
      } catch {
        setAddressSelectorOpen(true);
      }
    };

    initLocation();
  }, [checkServiceability, detectLocation]);

  const setComingSoon = (open: boolean, stateName: string = '', districtName?: string) => {
    setComingSoonOpen(open);
    setComingSoonState(stateName);
    setComingSoonDistrict(districtName);
  };

  // Revalidate on app foreground if admin location config version changed
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'active' && (selectedDistrict || selectedPostalCode || extraMeta?.latitude !== undefined)) {
        const latestVer = await locationService.getConfigVersion();
        if (latestVer && configVersionRef.current !== latestVer) {
          await checkServiceability();
        }
      }
    });
    return () => sub.remove();
  }, [checkServiceability, selectedDistrict, selectedPostalCode, extraMeta]);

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
        formattedAddress,
        isServiceable,
        availabilityStatus,
        configurationVersion,
        isCheckingLocation,
        serviceabilityDetails,
        locationPermissionDenied,
        setLocation,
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
