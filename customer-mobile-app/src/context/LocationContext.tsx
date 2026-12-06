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

export interface ServiceabilityInfo {
  isServiceable?: boolean;
  reason?: string;
  expectedLaunchDate?: string | null;
  comingSoonMessage?: string | null;
  launchAnnouncement?: string | null;
  bannerUrl?: string | null;
  allowBrowsing?: boolean;
  allowOrdering?: boolean;
  noticeMessage?: string | null;
}

export interface LocationExtraMeta {
  city?: string;
  town?: string;
  serviceArea?: string;
  locality?: string;
  postalCode?: string;
  latitude?: number;
  longitude?: number;
  formattedAddress?: string;
}

interface LocationContextValue {
  selectedAddressId: string | null;
  selectedState: string;
  selectedDistrict: string;
  selectedLocality?: string;
  selectedPostalCode?: string;
  formattedAddress?: string;
  isServiceable: boolean;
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
  formattedAddress: undefined,
  isServiceable: false,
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
  const [isServiceable, setIsServiceable] = useState<boolean>(false);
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

    if (!targetState && !targetDistrict && !meta?.postalCode && meta?.latitude === undefined) {
      setIsServiceable(false);
      setServiceabilityDetails(null);
      return false;
    }

    setIsCheckingLocation(true);
    try {
      const data = await locationService.checkServiceability(targetState, targetDistrict, undefined, meta);
      const serviceable = Boolean(data.serviceable ?? data.isServiceable);
      setIsServiceable(serviceable);
      setServiceabilityDetails(data);
      if (data.configurationVersion) configVersionRef.current = Number(data.configurationVersion);
      if (data.locality || data.serviceArea) setSelectedLocality(data.locality || data.serviceArea);
      if (data.postalCode) setSelectedPostalCode(data.postalCode);
      setIsCheckingLocation(false);
      return serviceable;
    } catch {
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
      setSelectedLocality(extra.serviceArea || extra.locality);
      setSelectedPostalCode(extra.postalCode);
      if (extra.formattedAddress) setFormattedAddress(extra.formattedAddress);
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
      if (isManual) {
        await AsyncStorage.setItem(IS_MANUAL_KEY, 'true');
      }
    } catch {
      // Ignore storage error
    }

    const serviceable = await checkServiceability(state, district, extra);
    if (!serviceable) {
      setComingSoonOpen(true);
      setComingSoonState(state);
      setComingSoonDistrict(district);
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

      const existing = await Location.getForegroundPermissionsAsync();
      let status = existing.status;

      if (status !== 'granted') {
        const requested = await Location.requestForegroundPermissionsAsync();
        status = requested.status;
        await AsyncStorage.setItem(PERMISSION_ASKED_KEY, 'true');
      }

      if (status !== 'granted') {
        setLocationPermissionDenied(true);
        await AsyncStorage.setItem(PERMISSION_DENIED_KEY, 'true');
        setIsCheckingLocation(false);
        setAddressSelectorOpen(true);
        return;
      }

      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });

      if (position.timestamp && Date.now() - position.timestamp > 60_000) {
        console.warn('Rejected stale GPS reading in LocationContext');
        setAddressSelectorOpen(true);
        return;
      }

      const res = await locationService.resolveCoordinates(
        position.coords.latitude,
        position.coords.longitude
      );

      if (res && res.resolvedLocation && (res.resolvedLocation.district || res.resolvedLocation.city || res.resolvedLocation.postalCode)) {
        const district = res.resolvedLocation.district || res.resolvedLocation.city || '';
        const state = res.resolvedLocation.state || '';
        const serviceable = res.serviceability ? Boolean(res.serviceability.isServiceable) : false;
        const resolvedMeta: LocationExtraMeta = {
          city: res.resolvedLocation.city,
          locality: res.resolvedLocation.serviceArea || res.resolvedLocation.area,
          postalCode: res.resolvedLocation.postalCode,
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
          formattedAddress: res.resolvedLocation.formattedAddress,
        };

        setSelectedState(state);
        setSelectedDistrict(district);
        setExtraMeta(resolvedMeta);
        setSelectedLocality(resolvedMeta.locality);
        setSelectedPostalCode(resolvedMeta.postalCode);
        setFormattedAddress(res.resolvedLocation.formattedAddress);
        setIsServiceable(serviceable);
        setServiceabilityDetails(res.serviceability || null);
        if (res.serviceability?.configurationVersion) {
          configVersionRef.current = Number(res.serviceability.configurationVersion);
        }

        await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_STATE, state);
        await AsyncStorage.setItem(STORAGE_KEYS.LOCATION_DISTRICT, district);
        await AsyncStorage.setItem(EXTRA_META_KEY, JSON.stringify(resolvedMeta));
        await AsyncStorage.setItem(IS_MANUAL_KEY, 'false');

        if (!serviceable) {
          setComingSoonOpen(true);
          setComingSoonState(state);
          setComingSoonDistrict(district);
        }
      } else {
        // Unresolved: prompt user without falling back to an enabled district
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

        if (storedDistrict || parsedExtra?.postalCode || parsedExtra?.latitude !== undefined) {
          setSelectedState(storedState || '');
          setSelectedDistrict(storedDistrict || '');
          setExtraMeta(parsedExtra);
          if (parsedExtra.locality) setSelectedLocality(parsedExtra.locality);
          if (parsedExtra.postalCode) setSelectedPostalCode(parsedExtra.postalCode);
          if (parsedExtra.formattedAddress) setFormattedAddress(parsedExtra.formattedAddress);
          if (storedAddrId) setSelectedAddressId(storedAddrId);

          // Revalidate current configuration via backend SSOT
          const serviceable = await checkServiceability(storedState || '', storedDistrict || '', parsedExtra);
          if (!serviceable) {
            setComingSoonOpen(true);
            setComingSoonState(storedState || '');
            setComingSoonDistrict(storedDistrict || '');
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
        formattedAddress,
        isServiceable,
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
