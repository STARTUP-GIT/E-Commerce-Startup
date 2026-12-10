'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  MapPin,
  Crosshair,
  Search,
  Map,
  Edit3,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Building2,
  Home,
  Compass,
  Info,
  RotateCcw,
  Navigation,
  X,
  ExternalLink,
  ArrowRight,
  Check,
  Sparkles,
} from 'lucide-react';
import { ShopInteractiveMap } from './ShopInteractiveMap';
import {
  fetchPlaceDetailsBrowserNew,
  searchPlacesBrowserNew,
  startAccurateGeolocationWatch,
} from '@/lib/googleMaps';
import { Input } from '@/shared/components/Input';
import { Button } from '@/shared/components/Button';
import { Badge } from '@/shared/components/Badge';
import { useUIStore } from '@/lib/store/uiStore';

export interface StructuredShopAddress {
  doorNo: string;
  buildingName: string;
  street: string;
  cross: string;
  area: string;
  sublocality?: string;
  landmark: string;
  city: string;
  district: string;
  state: string;
  postalCode: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  deviceLatitude?: number | null;
  deviceLongitude?: number | null;
  placeId?: string;
  locationSource: 'GPS_DETECTED' | 'GPS_APPROXIMATE' | 'ADDRESS_SEARCHED' | 'MAP_PIN_SELECTED' | 'MANUALLY_ENTERED';
  accuracyMeters: number | null;
  lastLocationUpdatedAt?: string;
  formattedAddress: string;
  addressLine1: string;
  addressLine2: string;
  directionsForRider?: string;
  confirmedAt?: string;
}

interface ShopPickupAddressFormProps {
  initialAddress?: Partial<StructuredShopAddress>;
  onAddressChange: (addr: StructuredShopAddress) => void;
  allStates: Array<{ name: string; isEnabled: boolean }>;
  districts: Array<{ name: string; isEnabled: boolean }>;
  selectedState: string;
  onStateChange: (state: string) => void;
  selectedDistrict: string;
  onDistrictChange: (district: string) => void;
  districtRequired?: boolean;
  isLoadingConfig?: boolean;
  isLoadingDistricts?: boolean;
  disabled?: boolean;
}

export function ShopPickupAddressForm({
  initialAddress,
  onAddressChange,
  allStates,
  districts,
  selectedState,
  onStateChange,
  selectedDistrict,
  onDistrictChange,
  districtRequired = true,
  isLoadingConfig = false,
  isLoadingDistricts = false,
  disabled = false,
}: ShopPickupAddressFormProps) {
  const showToast = useUIStore((s) => s.showToast);

  // Address field states
  const [doorNo, setDoorNo] = useState(initialAddress?.doorNo || '');
  const [buildingName, setBuildingName] = useState(initialAddress?.buildingName || '');
  const [street, setStreet] = useState(initialAddress?.street || '');
  const [cross, setCross] = useState(initialAddress?.cross || '');
  const [area, setArea] = useState(initialAddress?.area || '');
  const [sublocality, setSublocality] = useState(initialAddress?.sublocality || '');
  const [landmark, setLandmark] = useState(initialAddress?.landmark || '');
  const [city, setCity] = useState(initialAddress?.city || '');
  const [postalCode, setPostalCode] = useState(initialAddress?.postalCode || '');
  const [country, setCountry] = useState(initialAddress?.country || 'India');
  const [formattedAddressOverride, setFormattedAddressOverride] = useState(initialAddress?.formattedAddress || '');
  const [directionsForRider, setDirectionsForRider] = useState(initialAddress?.directionsForRider || '');

  // Confirmed Entrance Pin coordinates
  const [latitude, setLatitude] = useState<number | null>(
    initialAddress?.latitude !== undefined && initialAddress?.latitude !== null ? Number(initialAddress.latitude) : null
  );
  const [longitude, setLongitude] = useState<number | null>(
    initialAddress?.longitude !== undefined && initialAddress?.longitude !== null ? Number(initialAddress.longitude) : null
  );

  // Separate Device GPS coordinates
  const [deviceCoords, setDeviceCoords] = useState<{ latitude: number; longitude: number } | null>(
    initialAddress?.deviceLatitude && initialAddress?.deviceLongitude
      ? { latitude: Number(initialAddress.deviceLatitude), longitude: Number(initialAddress.deviceLongitude) }
      : null
  );

  const [locationSource, setLocationSource] = useState<
    'GPS_DETECTED' | 'GPS_APPROXIMATE' | 'ADDRESS_SEARCHED' | 'MAP_PIN_SELECTED' | 'MANUALLY_ENTERED'
  >(initialAddress?.locationSource || 'MANUALLY_ENTERED');

  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(
    initialAddress?.accuracyMeters !== undefined ? initialAddress.accuracyMeters : null
  );
  const [placeId, setPlaceId] = useState<string>(initialAddress?.placeId || '');
  const [lastLocationUpdatedAt, setLastLocationUpdatedAt] = useState<string | undefined>(
    initialAddress?.lastLocationUpdatedAt
  );

  // UI interaction states
  const [isLocating, setIsLocating] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [gpsWarning, setGpsWarning] = useState<string | null>(null);
  const [streetMissingWarning, setStreetMissingWarning] = useState(false);
  const [pinCodeError, setPinCodeError] = useState<string | null>(null);
  const [candidateAreas, setCandidateAreas] = useState<string[]>([]);
  const [shopServiceability, setShopServiceability] = useState<any | null>(null);
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [requestSubmitted, setRequestSubmitted] = useState(false);
  const [isConfirmed, setIsConfirmed] = useState(Boolean(initialAddress?.latitude && initialAddress?.longitude));
  const [pendingPinAddress, setPendingPinAddress] = useState<{
    doorNo?: string;
    buildingName?: string;
    street?: string;
    cross?: string;
    area?: string;
    sublocality?: string;
    candidateAreas?: string[];
    landmark?: string;
    city?: string;
    district?: string;
    state?: string;
    postalCode?: string;
    country?: string;
    formattedAddress?: string;
    placeId?: string;
  } | null>(null);

  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const mapGeocodeDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const initialLoadedRef = useRef(false);
  const activeGeocodeReqId = useRef(0);
  const isManuallyEditedRef = useRef<{ [field: string]: boolean }>({});
  const stopGeoWatchRef = useRef<(() => void) | null>(null);
  const watchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const sessionTokenRef = useRef<string>('');

  const getOrCreateSessionToken = () => {
    if (!sessionTokenRef.current) {
      sessionTokenRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return sessionTokenRef.current;
  };

  const rotateSessionToken = () => {
    sessionTokenRef.current = '';
  };

  // Clean up GPS watch on unmount
  useEffect(() => {
    return () => {
      if (stopGeoWatchRef.current) {
        stopGeoWatchRef.current();
        stopGeoWatchRef.current = null;
      }
      if (watchTimeoutRef.current) {
        clearTimeout(watchTimeoutRef.current);
      }
      if (mapGeocodeDebounceRef.current) {
        clearTimeout(mapGeocodeDebounceRef.current);
      }
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
      }
    };
  }, []);

  // Sync initial address if updated from parent (only once on load to avoid overwriting user edits)
  useEffect(() => {
    if (!initialLoadedRef.current && initialAddress) {
      initialLoadedRef.current = true;
      if (initialAddress.doorNo !== undefined) setDoorNo(initialAddress.doorNo || '');
      if (initialAddress.buildingName !== undefined) setBuildingName(initialAddress.buildingName || '');
      if (initialAddress.street !== undefined) setStreet(initialAddress.street || '');
      if (initialAddress.cross !== undefined) setCross(initialAddress.cross || '');
      if (initialAddress.area !== undefined) setArea(initialAddress.area || '');
      if (initialAddress.sublocality !== undefined) setSublocality(initialAddress.sublocality || '');
      if (initialAddress.landmark !== undefined) setLandmark(initialAddress.landmark || '');
      if (initialAddress.city !== undefined) setCity(initialAddress.city || '');
      if (initialAddress.postalCode !== undefined) setPostalCode(initialAddress.postalCode || '');
      if (initialAddress.country !== undefined) setCountry(initialAddress.country || 'India');
      if (initialAddress.formattedAddress !== undefined) setFormattedAddressOverride(initialAddress.formattedAddress || '');
      if (initialAddress.latitude !== undefined && initialAddress.latitude !== null) {
        setLatitude(Number(initialAddress.latitude));
      }
      if (initialAddress.longitude !== undefined && initialAddress.longitude !== null) {
        setLongitude(Number(initialAddress.longitude));
      }
      if (initialAddress.locationSource) {
        setLocationSource(initialAddress.locationSource);
      }
      if (initialAddress.accuracyMeters !== undefined) {
        setAccuracyMeters(initialAddress.accuracyMeters);
      }
      if (initialAddress.placeId !== undefined) {
        setPlaceId(initialAddress.placeId || '');
      }
      if (initialAddress.lastLocationUpdatedAt !== undefined) {
        setLastLocationUpdatedAt(initialAddress.lastLocationUpdatedAt);
      }
      if (initialAddress.directionsForRider) {
        setDirectionsForRider(initialAddress.directionsForRider);
      }
      // Preserve existing user-saved values against accidental pin-refresh overwrites
      if (initialAddress.doorNo) isManuallyEditedRef.current.doorNo = true;
      if (initialAddress.buildingName) isManuallyEditedRef.current.buildingName = true;
      if (initialAddress.street) isManuallyEditedRef.current.street = true;
      if (initialAddress.cross) isManuallyEditedRef.current.cross = true;
      if (initialAddress.area) isManuallyEditedRef.current.area = true;
      if (initialAddress.landmark) isManuallyEditedRef.current.landmark = true;
      if (initialAddress.city) isManuallyEditedRef.current.city = true;
      if (initialAddress.postalCode) isManuallyEditedRef.current.postalCode = true;
    }
  }, [initialAddress]);

  // Derive compiled formatted dispatch address
  const deriveLines = useCallback(() => {
    const line1Parts: string[] = [];
    if (doorNo.trim()) line1Parts.push(doorNo.trim());
    if (buildingName.trim() && !doorNo.trim().includes(buildingName.trim())) line1Parts.push(buildingName.trim());
    if (street.trim() && !line1Parts.includes(street.trim())) line1Parts.push(street.trim());
    const addressLine1 = line1Parts.length > 0 ? line1Parts.join(', ') : street.trim() || '';

    const line2Parts: string[] = [];
    if (cross.trim()) line2Parts.push(cross.trim());
    if (sublocality.trim() && sublocality.trim().toLowerCase() !== area.trim().toLowerCase()) {
      line2Parts.push(sublocality.trim());
    }
    if (area.trim() && !addressLine1.includes(area.trim())) line2Parts.push(area.trim());
    if (landmark.trim() && !addressLine1.includes(landmark.trim())) line2Parts.push(`Near ${landmark.trim()}`);
    if (directionsForRider.trim()) line2Parts.push(`Note: ${directionsForRider.trim()}`);
    const addressLine2 = line2Parts.join(', ');

    const fullParts: string[] = [];
    if (addressLine1) fullParts.push(addressLine1);
    if (addressLine2) fullParts.push(addressLine2);
    if (city.trim()) fullParts.push(city.trim());
    if (selectedDistrict.trim() && selectedDistrict.trim().toLowerCase() !== city.trim().toLowerCase()) {
      fullParts.push(selectedDistrict.trim());
    }
    if (selectedState.trim() && postalCode.trim()) {
      fullParts.push(`${selectedState.trim()} - ${postalCode.trim()}`);
    } else if (selectedState.trim()) {
      fullParts.push(selectedState.trim());
    }
    if (country.trim()) fullParts.push(country.trim());
    const composedFormattedAddress = fullParts.join(', ');
    const formattedAddress = formattedAddressOverride.trim() || composedFormattedAddress;

    return { addressLine1, addressLine2, formattedAddress };
  }, [doorNo, buildingName, street, cross, sublocality, area, landmark, directionsForRider, city, selectedDistrict, selectedState, postalCode, country, formattedAddressOverride]);

  // Emit changes to parent
  useEffect(() => {
    const { addressLine1, addressLine2, formattedAddress } = deriveLines();
    onAddressChange({
      doorNo,
      buildingName,
      street,
      cross,
      area,
      sublocality,
      landmark,
      city,
      district: selectedDistrict,
      state: selectedState,
      postalCode,
      country,
      latitude,
      longitude,
      deviceLatitude: deviceCoords?.latitude,
      deviceLongitude: deviceCoords?.longitude,
      placeId: placeId || undefined,
      locationSource,
      accuracyMeters,
      lastLocationUpdatedAt,
      formattedAddress,
      addressLine1,
      addressLine2,
      directionsForRider,
    });
  }, [
    doorNo,
    buildingName,
    street,
    cross,
    sublocality,
    area,
    landmark,
    city,
    selectedDistrict,
    selectedState,
    postalCode,
    country,
    formattedAddressOverride,
    latitude,
    longitude,
    deviceCoords,
    placeId,
    locationSource,
    accuracyMeters,
    lastLocationUpdatedAt,
    directionsForRider,
    deriveLines,
    onAddressChange,
  ]);

  // Validate 6-digit Indian PIN
  const handlePostalChange = (val: string) => {
    const cleaned = val.replace(/\D/g, '').slice(0, 6);
    setPostalCode(cleaned);
    if (cleaned.length > 0 && cleaned.length < 6) {
      setPinCodeError('Indian postal PIN code must be exactly 6 digits.');
    } else if (cleaned.length === 6 && cleaned.startsWith('0')) {
      setPinCodeError('Indian postal PIN codes cannot start with 0.');
    } else {
      setPinCodeError(null);
    }
  };

  // Applies resolved address data to form fields with overwrite protection for user-entered values unless forceOverwrite is requested
  const applyAddressData = (
    data: {
      doorNo?: string;
      buildingName?: string;
      street?: string;
      cross?: string;
      area?: string;
      sublocality?: string;
      candidateAreas?: string[];
      landmark?: string;
      city?: string;
      district?: string;
      state?: string;
      postalCode?: string;
      country?: string;
      formattedAddress?: string;
      placeId?: string;
    },
    forceOverwrite = false
  ) => {
    let preservedManualEdit = false;

    const canUpdate = (field: string, currentVal: string, incomingVal?: string) => {
      if (!incomingVal) return false;
      if (forceOverwrite) return true;
      const isEdited = Boolean(isManuallyEditedRef.current[field]) && Boolean(currentVal.trim());
      if (isEdited && currentVal.trim().toLowerCase() !== incomingVal.trim().toLowerCase()) {
        preservedManualEdit = true;
        return false;
      }
      return true;
    };

    if (canUpdate('doorNo', doorNo, data.doorNo) && data.doorNo) {
      setDoorNo(data.doorNo);
    }
    if (canUpdate('buildingName', buildingName, data.buildingName) && data.buildingName) {
      setBuildingName(data.buildingName);
    }
    // STRICT: ONLY set street if an actual route/road exists - NEVER fallback to locality or area!
    if (canUpdate('street', street, data.street) && data.street) {
      setStreet(data.street);
    }
    if (canUpdate('cross', cross, data.cross) && data.cross) {
      setCross(data.cross);
    }
    if (canUpdate('area', area, data.area) && data.area) {
      setArea(data.area);
    }
    if (canUpdate('sublocality', sublocality, data.sublocality) && data.sublocality) {
      setSublocality(data.sublocality);
    }
    if (data.candidateAreas && Array.isArray(data.candidateAreas) && data.candidateAreas.length > 0) {
      setCandidateAreas(data.candidateAreas);
    }
    if (canUpdate('landmark', landmark, data.landmark) && data.landmark) {
      setLandmark(data.landmark);
    }
    if (canUpdate('city', city, data.city) && data.city) {
      setCity(data.city);
    }
    if (canUpdate('formattedAddress', formattedAddressOverride, data.formattedAddress) && data.formattedAddress) {
      setFormattedAddressOverride(data.formattedAddress);
    }
    if (canUpdate('country', country, data.country) && data.country) {
      setCountry(data.country);
    }
    if (data.state && (forceOverwrite || !selectedState)) {
      onStateChange(data.state);
    }
    if (data.district && (forceOverwrite || !selectedDistrict)) {
      onDistrictChange(data.district);
    }
    if (canUpdate('postalCode', postalCode, data.postalCode) && data.postalCode) {
      setPostalCode(data.postalCode);
    }
    if (data.placeId) {
      setPlaceId(data.placeId);
    }
    setStreetMissingWarning(!data.street && !street.trim());

    if (!forceOverwrite && preservedManualEdit) {
      setPendingPinAddress(data);
    } else {
      setPendingPinAddress(null);
    }
  };

  const stopGpsWatch = useCallback(() => {
    if (stopGeoWatchRef.current) {
      stopGeoWatchRef.current();
      stopGeoWatchRef.current = null;
    }
    if (watchTimeoutRef.current) {
      clearTimeout(watchTimeoutRef.current);
      watchTimeoutRef.current = null;
    }
    setIsLocating(false);
  }, []);

  // Reverse geocodes coordinates via authoritative backend Geocoding API + Roads API with race-condition & manual-edit protection
  const reverseGeocode = async (
    lat: number,
    lng: number,
    reqId: number,
    forceOverwrite = false,
    placeSupplemental?: {
      doorNo?: string;
      buildingName?: string;
      street?: string;
      cross?: string;
      area?: string;
      sublocality?: string;
      landmark?: string;
      city?: string;
      district?: string;
      state?: string;
      postalCode?: string;
      country?: string;
      formattedAddress?: string;
      placeId?: string;
      accuracyMeters?: number | null;
      locationSource?: string;
    }
  ) => {
    try {
      const res = await fetch('/api/locations/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: lat,
          longitude: lng,
          accuracyMeters: placeSupplemental?.accuracyMeters ?? accuracyMeters ?? undefined,
          locationSource:
            placeSupplemental?.locationSource ??
            (locationSource === 'MAP_PIN_SELECTED'
              ? 'MAP_PIN'
              : locationSource === 'ADDRESS_SEARCHED'
              ? 'GOOGLE_PLACES'
              : locationSource === 'MANUALLY_ENTERED'
              ? 'MANUAL_FORM'
              : 'DEVICE_GPS'),
          placeId: placeSupplemental?.placeId || placeId || undefined,
          role: 'SELLER',
          userRole: 'SELLER',
          source: 'SELLER_WEB',
        }),
      });

      if (!res.ok) {
        if (reqId === activeGeocodeReqId.current) {
          setGpsWarning('Google Geocoding failed for these coordinates. Please fill or verify fields manually.');
        }
        return;
      }
      const data = await res.json();
      if (reqId !== activeGeocodeReqId.current) return;

      if (data?.serviceability) {
        setShopServiceability(data.serviceability);
        setRequestSubmitted(false);
      }

      const loc = data?.resolvedLocation || data?.place;
      const geocodeStatus = data?.geocodeStatus || loc?.geocodeStatus;
      const geocodeError = data?.geocodeError || loc?.geocodeError;

      if (geocodeStatus && geocodeStatus !== 'OK' && !loc && !placeSupplemental) {
        setGpsWarning(geocodeError || 'Google Geocoding could not resolve address components here. Enter fields manually.');
        return;
      }

      if (loc || placeSupplemental) {
        applyAddressData(
          {
            doorNo: loc?.doorNo || placeSupplemental?.doorNo,
            buildingName: loc?.buildingName || placeSupplemental?.buildingName,
            street: loc?.street || loc?.nearestRoadName || placeSupplemental?.street,
            cross: loc?.cross || placeSupplemental?.cross,
            area: loc?.area || loc?.serviceArea || placeSupplemental?.area,
            sublocality: loc?.sublocality || placeSupplemental?.sublocality,
            candidateAreas: loc?.candidateAreas,
            landmark: loc?.landmark || placeSupplemental?.landmark,
            city: loc?.city || placeSupplemental?.city,
            district: loc?.district || placeSupplemental?.district,
            state: loc?.state || placeSupplemental?.state,
            postalCode: loc?.postalCode || placeSupplemental?.postalCode,
            country: loc?.country || placeSupplemental?.country,
            formattedAddress: loc?.formattedAddress || placeSupplemental?.formattedAddress,
            placeId: placeSupplemental?.placeId || loc?.placeId,
          },
          forceOverwrite
        );
      }
    } catch {
      if (reqId === activeGeocodeReqId.current) {
        setGpsWarning('Network error while reverse-geocoding pin coordinates. Selected coordinates are kept.');
      }
    }
  };

  // 1. "Use Current Location" (Fresh High-Accuracy GPS via getCurrentPosition + watchPosition)
  const handleUseCurrentLocation = () => {
    if (typeof window === 'undefined' || !navigator.geolocation) {
      showToast('Geolocation is not supported by your browser. Please search or enter address manually.', 'error');
      return;
    }

    stopGpsWatch();
    setIsLocating(true);
    setGpsWarning(null);

    let bestAcc = Infinity;
    let hasCapturedFreshFix = false;
    let lastGeocodedKey = '';

    const stopWatch = startAccurateGeolocationWatch({
      enableHighAccuracy: true,
      timeoutMs: 15000,
      maxCacheAgeMs: 15000,
      onFix: (fix) => {
        const { latitude: lat, longitude: lng, accuracyMeters: acc, timestamp } = fix;
        hasCapturedFreshFix = true;
        setDeviceCoords({ latitude: lat, longitude: lng });
        setLastLocationUpdatedAt(new Date(timestamp || Date.now()).toISOString());

        const accRank = acc ?? Infinity;
        if (accRank < bestAcc || !latitude) {
          bestAcc = accRank;
          setLatitude(lat);
          setLongitude(lng);
          setAccuracyMeters(acc);
          setPlaceId('');
          setIsConfirmed(false);

          if (acc !== null && acc <= 20) {
            setLocationSource('GPS_DETECTED');
            setGpsWarning(null);
          } else {
            setLocationSource('GPS_APPROXIMATE');
            if (acc !== null && acc > 30) {
              setGpsWarning(
                `Device reported ±${acc}m GPS accuracy (coarse signal). You can retry GPS, search, or drag the pin to your exact shop entrance.`
              );
            }
          }

          const coordKey = `${lat.toFixed(6)},${lng.toFixed(6)}`;
          if (coordKey !== lastGeocodedKey) {
            lastGeocodedKey = coordKey;
            const reqId = ++activeGeocodeReqId.current;
            reverseGeocode(lat, lng, reqId, false, {
              accuracyMeters: acc,
              locationSource: 'DEVICE_GPS',
            });
          }
        }

        if (acc !== null && acc <= 15) {
          stopGpsWatch();
          showToast(`GPS location captured (±${acc}m). Please confirm your shop entrance on the map.`, 'success');
        }
      },
      onError: (msg) => {
        stopGpsWatch();
        setGpsWarning(msg);
        showToast(msg, 'error');
      },
    });

    stopGeoWatchRef.current = stopWatch;
    watchTimeoutRef.current = setTimeout(() => {
      stopGpsWatch();
      if (!hasCapturedFreshFix) {
        setGpsWarning('Timed out waiting for fresh GPS readings. Please retry or place your pin manually.');
      }
    }, 20000);
  };

  // 2. Google Places Autocomplete (New) via Backend Proxy with Session Tokens & Field Masks
  const handleSearchChange = (query: string) => {
    setSearchQuery(query);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);

    if (query.trim().length < 2) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }

    setIsSearching(true);
    searchDebounceRef.current = setTimeout(async () => {
      await fetchPlacesAutocomplete(query);
    }, 350);
  };

  const fetchPlacesAutocomplete = async (query: string) => {
    try {
      const cityHint = selectedDistrict || city;

      // Primary: Browser Places API (New) via NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
      const browserSuggestions = await searchPlacesBrowserNew(query, {
        cityHint,
        lat: latitude ?? undefined,
        lng: longitude ?? undefined,
      });
      if (browserSuggestions && browserSuggestions.length > 0) {
        setSearchResults(browserSuggestions);
        setShowSearchResults(true);
        return;
      }

      const sessionToken = getOrCreateSessionToken();
      const params = new URLSearchParams({
        q: query,
        sessionToken,
      });
      if (cityHint) params.set('city', cityHint);
      if (latitude !== null && longitude !== null) {
        params.set('lat', String(latitude));
        params.set('lng', String(longitude));
      }

      const res = await fetch(`/api/locations/search?${params.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const results = (data.results || []).map((r: any) => ({
          ...r,
          mainText: r.mainText || r.street || r.buildingName || r.area || r.city || r.formattedAddress,
          secondaryText:
            r.secondaryText || [r.area, r.city, r.state, r.postalCode].filter(Boolean).join(', '),
        }));
        setSearchResults(results);
        setShowSearchResults(true);
      }
    } catch {
      setSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  // When user clicks a suggestion: resolve Place Details (New), then reverse-geocode exact coordinates
  const handleSelectSearchResult = async (result: any) => {
    stopGpsWatch();
    setShowSearchResults(false);
    setSearchQuery(result.formattedAddress || result.mainText || '');

    if (result.rawPrediction || (result.isGooglePlace && result.placeId)) {
      try {
        let place: any = result.rawPrediction ? await fetchPlaceDetailsBrowserNew(result) : null;
        if (!place && result.placeId) {
          const sessionToken = getOrCreateSessionToken();
          const params = new URLSearchParams({
            placeId: result.placeId,
            sessionToken,
            userRole: 'SELLER',
          });
          const res = await fetch(`/api/locations/place-details?${params.toString()}`);
          rotateSessionToken();
          if (res.ok) {
            const data = await res.json();
            place = data?.place || null;
          }
        }
        if (place && typeof place.latitude === 'number' && typeof place.longitude === 'number') {
          const lat = place.latitude;
          const lng = place.longitude;
          setLatitude(lat);
          setLongitude(lng);
          setPlaceId(place.placeId || result.placeId);
          setLocationSource('ADDRESS_SEARCHED');
          setAccuracyMeters(null);
          setLastLocationUpdatedAt(new Date().toISOString());
          setGpsWarning(null);
          setIsConfirmed(false);

          const reqId = ++activeGeocodeReqId.current;
          await reverseGeocode(lat, lng, reqId, true, {
            doorNo: place.doorNo,
            buildingName: place.buildingName,
            street: place.street,
            cross: place.cross,
            area: place.area,
            sublocality: place.sublocality,
            landmark: place.landmark,
            city: place.city,
            district: place.district,
            state: place.state,
            postalCode: place.postalCode,
            country: place.country,
            formattedAddress: place.formattedAddress,
            placeId: place.placeId || result.placeId,
            accuracyMeters: null,
            locationSource: 'GOOGLE_PLACES',
          });
          showToast('Place located and reverse-geocoded. Fine-tune entrance pin on map if needed.', 'success');
          return;
        }
      } catch {
        rotateSessionToken();
      }
    }

    await fallbackSelect(result);
  };

  const fallbackSelect = async (result: any) => {
    if (result.latitude != null && result.longitude != null) {
      const lat = Number(result.latitude);
      const lng = Number(result.longitude);
      setLatitude(lat);
      setLongitude(lng);
      if (result.placeId) setPlaceId(result.placeId);
      setLocationSource('ADDRESS_SEARCHED');
      setAccuracyMeters(result.accuracyMeters ?? null);
      setLastLocationUpdatedAt(new Date().toISOString());
      setGpsWarning(null);
      setIsConfirmed(false);

      const reqId = ++activeGeocodeReqId.current;
      await reverseGeocode(lat, lng, reqId, true, {
        doorNo: result.doorNo,
        buildingName: result.buildingName,
        street: result.street,
        cross: result.cross,
        area: result.area,
        sublocality: result.sublocality,
        landmark: result.landmark,
        city: result.city,
        district: result.district,
        state: result.state,
        postalCode: result.postalCode,
        country: result.country,
        formattedAddress: result.formattedAddress,
        placeId: result.placeId,
        accuracyMeters: result.accuracyMeters ?? null,
        locationSource: 'GOOGLE_PLACES',
      });

      showToast('Address selected. Fine-tune entrance pin on the map if needed.', 'info');
    }
  };

  // 3. User moved pin on map (Authoritative Entrance Pin with 300ms debounce, preserving user-entered edits)
  const handleMapPinSelected = (lat: number, lng: number) => {
    stopGpsWatch();
    setLatitude(lat);
    setLongitude(lng);
    setPlaceId('');
    setLocationSource('MAP_PIN_SELECTED');
    setAccuracyMeters(null);
    setLastLocationUpdatedAt(new Date().toISOString());
    setGpsWarning(null);
    setIsConfirmed(false);

    if (mapGeocodeDebounceRef.current) {
      clearTimeout(mapGeocodeDebounceRef.current);
    }

    const reqId = ++activeGeocodeReqId.current;
    mapGeocodeDebounceRef.current = setTimeout(() => {
      reverseGeocode(lat, lng, reqId, false, {
        accuracyMeters: null,
        locationSource: 'MAP_PIN',
      });
    }, 300);
  };

  // 4. Confirm Location Handler
  const handleConfirmLocation = () => {
    if (!latitude || !longitude) {
      showToast('Please set your shop entrance on the map or use GPS before confirming.', 'error');
      return;
    }
    if (!doorNo.trim()) {
      showToast('Please enter your Shop / Door / Building Number.', 'error');
      return;
    }
    if (!street.trim()) {
      showToast('Please enter your Street / Road Name.', 'error');
      return;
    }
    if (!area.trim()) {
      showToast('Please enter your Area / Locality.', 'error');
      return;
    }
    if (!postalCode.trim() || postalCode.trim().length !== 6) {
      showToast('Please enter a valid 6-digit Indian PIN code.', 'error');
      return;
    }

    setIsConfirmed(true);
    setPendingPinAddress(null);
    const { addressLine1, addressLine2, formattedAddress } = deriveLines();
    onAddressChange({
      doorNo,
      buildingName,
      street,
      cross,
      area,
      sublocality,
      landmark,
      city,
      district: selectedDistrict,
      state: selectedState,
      postalCode,
      country,
      latitude,
      longitude,
      deviceLatitude: deviceCoords?.latitude,
      deviceLongitude: deviceCoords?.longitude,
      placeId: placeId || undefined,
      locationSource,
      accuracyMeters,
      lastLocationUpdatedAt: lastLocationUpdatedAt || new Date().toISOString(),
      formattedAddress,
      addressLine1,
      addressLine2,
      directionsForRider,
      confirmedAt: new Date().toISOString(),
    });
    showToast('Shop location & entrance confirmed successfully!', 'success');
  };

  const { addressLine1, addressLine2, formattedAddress } = deriveLines();

  return (
    <div className="space-y-4">
      {/* ─────────────────────────────────────────────────────────────
          SECTION A: RAPIDO-STYLE SEARCH & GPS CONTROLS
          ───────────────────────────────────────────────────────────── */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <MapPin className="h-4 w-4 text-emerald-400" />
              <span>Shop Pickup Location &amp; Entrance</span>
            </h4>
            <p className="text-[11px] text-white/50">
              Pinpoint your exact shop storefront entrance for delivery rider dispatch.
            </p>
          </div>

          {/* Use / Stop Current Location Action Button */}
          <Button
            type="button"
            size="sm"
            onClick={isLocating ? stopGpsWatch : handleUseCurrentLocation}
            disabled={disabled}
            className="h-9 px-3.5 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 font-semibold text-xs gap-2 shrink-0 cursor-pointer transition-all shadow-lg"
          >
            {isLocating ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                <span>Stop GPS Tracking</span>
              </>
            ) : (
              <>
                <Crosshair className="h-4 w-4 text-emerald-400" />
                <span>Use Current Location</span>
              </>
            )}
          </Button>
        </div>

        {/* Live Search Bar with Autocomplete */}
        <div className="relative">
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-white/40 pointer-events-none" />
            <Input
              type="text"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Search by main road, street, building, landmark, or neighbourhood (e.g. Vivekananda Nagar)..."
              className="pl-10 pr-9 h-10 text-xs bg-zinc-950/90 border-white/15 focus:border-emerald-500/60 rounded-xl"
              disabled={disabled}
            />
            {isSearching && (
              <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 animate-spin text-white/40" />
            )}
            {searchQuery && !isSearching && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setSearchResults([]);
                  setShowSearchResults(false);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-white/40 hover:text-white p-0.5 cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Autocomplete Suggestions Dropdown */}
          {showSearchResults && searchResults.length > 0 && (
            <div className="absolute top-full left-0 right-0 mt-1.5 z-30 rounded-xl border border-white/15 bg-zinc-950 shadow-2xl overflow-hidden backdrop-blur-xl max-h-60 overflow-y-auto divide-y divide-white/5">
              {searchResults.map((item, idx) => (
                <button
                  key={item.placeId || idx}
                  type="button"
                  onClick={() => handleSelectSearchResult(item)}
                  className="w-full text-left px-3.5 py-2.5 hover:bg-emerald-500/10 flex items-start gap-2.5 transition-colors cursor-pointer"
                >
                  <MapPin className="h-4 w-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-white truncate">{item.mainText || item.formattedAddress}</p>
                    {item.secondaryText && (
                      <p className="text-[11px] text-white/50 truncate mt-0.5">{item.secondaryText}</p>
                    )}
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* ─────────────────────────────────────────────────────────────
          SECTION B: INTERACTIVE MAP WITH ENTRANCE PIN & GPS DOT
          ───────────────────────────────────────────────────────────── */}
      <ShopInteractiveMap
        latitude={latitude}
        longitude={longitude}
        deviceLatitude={deviceCoords?.latitude ?? null}
        deviceLongitude={deviceCoords?.longitude ?? null}
        onLocationSelect={handleMapPinSelected}
        accuracyMeters={accuracyMeters}
        locationSource={locationSource}
        disabled={disabled}
        onUseCurrentLocation={handleUseCurrentLocation}
        isLocating={isLocating}
      />

      {/* Compact non-blocking GPS guidance notice when signal is weak or denied */}
      {gpsWarning && (
        <div className="p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/25 text-[11px] text-amber-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0" />
            <span>{gpsWarning}</span>
          </div>
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={isLocating || disabled}
            className="px-2 py-0.5 rounded bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-semibold cursor-pointer"
          >
            Retry GPS
          </button>
        </div>
      )}

      {/* Preserved manual edits notice when pin moved */}
      {pendingPinAddress && (
        <div className="p-2.5 rounded-xl bg-blue-500/10 border border-blue-500/25 text-[11px] text-blue-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Info className="h-3.5 w-3.5 text-blue-400 shrink-0" />
            <span>Pin moved — your manually entered address fields were preserved.</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => {
                isManuallyEditedRef.current = {};
                applyAddressData(pendingPinAddress, true);
                setPendingPinAddress(null);
                showToast('Address fields updated from pin location.', 'info');
              }}
              className="px-2 py-0.5 rounded bg-blue-500/25 hover:bg-blue-500/35 text-white font-semibold cursor-pointer"
            >
              Replace with pin address
            </button>
            <button
              type="button"
              onClick={() => setPendingPinAddress(null)}
              className="px-2 py-0.5 rounded bg-white/5 hover:bg-white/10 text-white/70 cursor-pointer"
            >
              Keep my edits
            </button>
          </div>
        </div>
      )}

      {/* Suggested Areas / Neighbourhoods Quick-Select Chips (Vivekananda Nagar Disambiguation) */}
      {candidateAreas.length > 0 && (
        <div className="p-3 rounded-xl bg-zinc-950/70 border border-white/10 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-white/60 flex items-center gap-1">
            <Sparkles className="h-3 w-3 text-emerald-400" />
            <span>Select exact neighbourhood:</span>
          </span>
          {candidateAreas.map((cand) => (
            <button
              key={cand}
              type="button"
              onClick={() => {
                isManuallyEditedRef.current.area = true;
                setArea(cand);
                showToast(`Area updated to "${cand}".`, 'success');
              }}
              className={`px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                area.toLowerCase() === cand.toLowerCase()
                  ? 'bg-emerald-500 text-black border-emerald-400 font-bold'
                  : 'bg-white/5 hover:bg-white/10 border-white/15 text-white/90'
              }`}
            >
              {cand}
            </button>
          ))}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────
          SECTION C: MANDATORY ALWAYS-VISIBLE EDIT ADDRESS FORM
          ───────────────────────────────────────────────────────────── */}
      <div className="rounded-2xl border border-white/10 bg-zinc-950/90 shadow-2xl p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between pb-2 border-b border-white/10 flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <Edit3 className="h-4 w-4 text-emerald-400" />
            <h5 className="text-xs font-bold text-white uppercase tracking-wider">
              Shop Address &amp; Dispatch Details
            </h5>
          </div>
          <div className="flex items-center gap-3">
            {latitude && longitude && (
              <div className="text-[10px] text-white/40 font-mono">
                Pin: {latitude.toFixed(6)}, {longitude.toFixed(6)}
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (!latitude || !longitude) {
                  showToast('Please place an entrance pin on the map first.', 'info');
                  return;
                }
                isManuallyEditedRef.current = {};
                const reqId = ++activeGeocodeReqId.current;
                reverseGeocode(latitude, longitude, reqId, true);
                showToast('Re-syncing address from map entrance pin...', 'info');
              }}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-white/5 hover:bg-white/10 text-white/80 border border-white/10 transition-colors cursor-pointer"
              title="Re-populate address fields directly from the green entrance pin"
            >
              <RotateCcw className="h-3 w-3 text-emerald-400" />
              <span>Re-sync address from map pin</span>
            </button>
          </div>
        </div>

        {/* Required Address Details */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Shop / Door / Building Number <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="e.g. Shop #4, Ground Floor"
              value={doorNo}
              onChange={(e) => {
                isManuallyEditedRef.current.doorNo = true;
                setDoorNo(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Building / Complex Name (Optional)
            </label>
            <Input
              placeholder="e.g. Sri Krishna Commercial Hub"
              value={buildingName}
              onChange={(e) => {
                isManuallyEditedRef.current.buildingName = true;
                setBuildingName(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Street / Road Name <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="e.g. Vishwashanti Road / 3rd Main Road"
              value={street}
              onChange={(e) => {
                isManuallyEditedRef.current.street = true;
                setStreet(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
              required
            />
            <span className="text-[10px] text-white/40">Strictly road or street name. Never locality or area.</span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Cross Road (Optional)
            </label>
            <Input
              placeholder="e.g. 2nd Cross / Near Circle"
              value={cross}
              onChange={(e) => {
                isManuallyEditedRef.current.cross = true;
                setCross(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Area / Locality <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="e.g. Vivekananda Nagar"
              value={area}
              onChange={(e) => {
                isManuallyEditedRef.current.area = true;
                setArea(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
              required
            />
            <span className="text-[10px] text-white/40">Fully editable. Correct any inaccurate neighbourhood here.</span>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Sub-locality (Optional)
            </label>
            <Input
              placeholder="e.g. Block A / Stage 1"
              value={sublocality}
              onChange={(e) => {
                isManuallyEditedRef.current.sublocality = true;
                setSublocality(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Landmark (Optional)
            </label>
            <Input
              placeholder="e.g. Near Vivekananda Circle / Opp Bank"
              value={landmark}
              onChange={(e) => {
                isManuallyEditedRef.current.landmark = true;
                setLandmark(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>
        </div>

        {streetMissingWarning && (
          <div className="p-2.5 rounded-xl border border-amber-500/25 bg-amber-500/10 text-[11px] text-amber-200">
            Google could not identify a street/road name at this pin. Enter the Street / Road Name manually above.
          </div>
        )}

        {/* City / District / State / PIN Code */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              City / Town <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="e.g. Mysuru"
              value={city}
              onChange={(e) => {
                isManuallyEditedRef.current.city = true;
                setCity(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
              required
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              District <span className="text-rose-400">*</span>
            </label>
            {districts.length > 0 ? (
              <select
                value={selectedDistrict}
                onChange={(e) => onDistrictChange(e.target.value)}
                disabled={disabled || isLoadingDistricts}
                className="w-full h-9 rounded-xl px-2.5 text-xs bg-zinc-900 border border-white/10 text-white outline-none focus:border-emerald-500/60"
              >
                <option value="">Select District</option>
                {districts.map((d: any) => (
                  <option key={d.name} value={d.name}>
                    {d.name} {!d.isEnabled ? '(Coming Soon)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                placeholder="District"
                value={selectedDistrict}
                onChange={(e) => onDistrictChange(e.target.value)}
                className="h-9 text-xs"
                disabled={disabled}
                required={districtRequired}
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              State <span className="text-rose-400">*</span>
            </label>
            {allStates.length > 0 ? (
              <select
                value={selectedState}
                onChange={(e) => onStateChange(e.target.value)}
                disabled={disabled || isLoadingConfig}
                className="w-full h-9 rounded-xl px-2.5 text-xs bg-zinc-900 border border-white/10 text-white outline-none focus:border-emerald-500/60"
              >
                <option value="">Select State</option>
                {allStates.map((st: any) => (
                  <option key={st.name} value={st.name}>
                    {st.name} {!st.isEnabled ? '(Coming Soon)' : ''}
                  </option>
                ))}
              </select>
            ) : (
              <Input
                placeholder="State"
                value={selectedState}
                onChange={(e) => onStateChange(e.target.value)}
                className="h-9 text-xs"
                disabled={disabled}
                required
              />
            )}
          </div>

          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Postal PIN Code <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="e.g. 570023"
              value={postalCode}
              onChange={(e) => {
                isManuallyEditedRef.current.postalCode = true;
                handlePostalChange(e.target.value);
              }}
              maxLength={6}
              className={`h-9 text-xs ${pinCodeError ? 'border-rose-500' : ''}`}
              disabled={disabled}
              required
            />
          </div>
        </div>

        {pinCodeError && (
          <p className="text-[11px] text-rose-400 font-medium">{pinCodeError}</p>
        )}

        {/* Optional Delivery Rider Instructions */}
        <div className="space-y-1.5">
          <label className="block text-[11px] font-semibold text-white/80">
            Instructions for Rider Pickup (Optional)
          </label>
          <Input
            placeholder="e.g. Ground floor glass shop, entrance next to ATM"
            value={directionsForRider}
            onChange={(e) => {
              isManuallyEditedRef.current.directionsForRider = true;
              setDirectionsForRider(e.target.value);
            }}
            className="h-9 text-xs"
            disabled={disabled}
          />
        </div>

        {/* Formatted Address & Country */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div className="sm:col-span-2 space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Formatted Dispatch Address (Editable)
            </label>
            <Input
              placeholder="Full formatted shop address (auto-composed if empty)"
              value={formattedAddressOverride}
              onChange={(e) => {
                isManuallyEditedRef.current.formattedAddress = true;
                setFormattedAddressOverride(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>
          <div className="space-y-1.5">
            <label className="block text-[11px] font-semibold text-white/80">
              Country <span className="text-rose-400">*</span>
            </label>
            <Input
              placeholder="India"
              value={country}
              onChange={(e) => {
                isManuallyEditedRef.current.country = true;
                setCountry(e.target.value);
              }}
              className="h-9 text-xs"
              disabled={disabled}
            />
          </div>
        </div>

        {/* Geographic Serviceability Result */}
        {shopServiceability && (
          <div
            className={`rounded-xl border p-3 space-y-1.5 ${
              shopServiceability.serviceable
                ? 'border-emerald-500/30 bg-emerald-500/10'
                : 'border-amber-500/30 bg-amber-500/10'
            }`}
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span
                className={`text-xs font-bold ${
                  shopServiceability.serviceable ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {shopServiceability.serviceable
                  ? `Serviceable Area: ${shopServiceability.matchedServiceArea?.name || shopServiceability.locality || shopServiceability.district}`
                  : `Coverage Status: ${shopServiceability.status}`}
              </span>
              {!shopServiceability.serviceable && shopServiceability.status === 'UNCONFIGURED' && (
                <Button
                  type="button"
                  disabled={submittingRequest || requestSubmitted}
                  onClick={async () => {
                    setSubmittingRequest(true);
                    try {
                      await fetch('/api/locations/request', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          state: selectedState,
                          district: selectedDistrict || city,
                          city,
                          locality: area || sublocality,
                          postalCode,
                          latitude,
                          longitude,
                          formattedAddress: formattedAddressOverride || undefined,
                          placeId: placeId || undefined,
                          requestType: 'SELLER',
                          source: 'SELLER_WEB',
                        }),
                      });
                      setRequestSubmitted(true);
                      showToast('Location request submitted to Admin for coverage review.', 'success');
                    } catch {
                      showToast('Failed to submit location request.', 'error');
                    } finally {
                      setSubmittingRequest(false);
                    }
                  }}
                  className="h-7 px-2.5 text-[11px] bg-amber-500 hover:bg-amber-400 text-black font-semibold"
                >
                  {requestSubmitted ? 'Submitted to Admin' : submittingRequest ? 'Submitting...' : 'Submit Location to Admin'}
                </Button>
              )}
            </div>
            {shopServiceability.reason && (
              <p className="text-[11px] text-white/75">{shopServiceability.reason}</p>
            )}
          </div>
        )}

        {/* Live Formatted Address Preview & Coordinates Confirmation */}
        <div className="rounded-xl border border-white/10 bg-zinc-900/80 p-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">
              Live Dispatch Address Preview
            </span>
            {latitude !== null && longitude !== null && (
              <span className="text-[10px] font-mono text-white/60">
                {latitude}, {longitude}
              </span>
            )}
          </div>
          <p className="text-xs text-emerald-300 font-medium leading-relaxed">
            {formattedAddress || 'Complete required address fields to view formatted preview'}
          </p>
        </div>

        {/* Confirmation Button */}
        <Button
          type="button"
          onClick={handleConfirmLocation}
          disabled={disabled || !latitude || !longitude || !doorNo || !street || !area || !postalCode}
          className="w-full h-10 bg-emerald-500 hover:bg-emerald-600 text-black font-bold text-xs sm:text-sm gap-2 cursor-pointer shadow-lg shadow-emerald-500/20"
        >
          <CheckCircle2 className="h-4 w-4" />
          <span>{isConfirmed ? 'Location & Address Confirmed' : 'Confirm Shop Location & Address'}</span>
        </Button>
      </div>
    </div>
  );
}
