'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Input } from '@/shared/components/Input';
import { Button } from '@/shared/components/Button';
import {
  Crosshair,
  Loader2,
  MapPin,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Search,
  X,
  Compass,
  Layers,
  AlertTriangle,
  Info,
} from 'lucide-react';

import {
  ATLAS_DARK_MAP_STYLES,
  fetchPlaceDetailsBrowserNew,
  getBrowserGoogleMapsKey,
  loadGoogleMapsBrowserApi,
  resetGoogleMapsLoader,
  searchPlacesBrowserNew,
  startAccurateGeolocationWatch,
} from '@/lib/googleMaps';

export interface CustomerResolvedLocation {
  doorNo?: string;
  buildingName?: string;
  street?: string;
  cross?: string;
  area?: string;
  sublocality?: string;
  landmark?: string;
  nearestRoadName?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  formattedAddress?: string;
  placeId?: string;
  geocodeStatus?: string;
  geocodeError?: string;
  locationSource?: 'GPS_DETECTED' | 'GPS_APPROXIMATE' | 'ADDRESS_SEARCHED' | 'MAP_PIN_SELECTED' | 'MANUALLY_ENTERED';
  accuracyMeters?: number | null;
  lastLocationUpdatedAt?: string;
  forceReplace?: boolean;
}

export interface LocationCoordinatesInputProps {
  latitude?: number | null | string;
  longitude?: number | null | string;
  onChange: (coords: { latitude: number | null; longitude: number | null }) => void;
  onAddressResolved?: (resolved: CustomerResolvedLocation) => void;
  initialPlaceId?: string | null;
  initialLocationSource?: string | null;
  initialAccuracyMeters?: number | null;
  disabled?: boolean;
  className?: string;
  helperText?: string;
}

export function LocationCoordinatesInput({
  latitude,
  longitude,
  onChange,
  onAddressResolved,
  initialPlaceId = null,
  initialLocationSource = null,
  initialAccuracyMeters = null,
  disabled = false,
  className = '',
  helperText = 'Search your address, use GPS, or drag the pin to your exact building entrance.',
}: LocationCoordinatesInputProps) {
  const [latInput, setLatInput] = useState<string>(
    latitude !== null && latitude !== undefined ? String(latitude) : ''
  );
  const [lngInput, setLngInput] = useState<string>(
    longitude !== null && longitude !== undefined ? String(longitude) : ''
  );

  const [isLocating, setIsLocating] = useState(false);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [geoSuccess, setGeoSuccess] = useState<string | null>(null);
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(initialAccuracyMeters ?? null);
  const [locationSource, setLocationSource] = useState<
    'GPS_DETECTED' | 'GPS_APPROXIMATE' | 'ADDRESS_SEARCHED' | 'MAP_PIN_SELECTED' | 'MANUALLY_ENTERED'
  >((initialLocationSource as any) || 'MANUALLY_ENTERED');
  const [placeId, setPlaceId] = useState<string>(initialPlaceId || '');
  const [deviceCoords, setDeviceCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  // Map & Search states
  const [showMap, setShowMap] = useState(true);
  const [mapsLoaded, setMapsLoaded] = useState(false);
  const [mapAuthError, setMapAuthError] = useState(false);
  const [mapLoadError, setMapLoadError] = useState(false);
  const [mapLoadAttempt, setMapLoadAttempt] = useState(0);
  const [mapType, setMapType] = useState<'roadmap' | 'satellite'>('roadmap');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const gpsMarkerRef = useRef<any>(null);
  const isInternalMoveRef = useRef(false);
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const pinGeocodeDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const stopGeoWatchRef = useRef<(() => void) | null>(null);
  const watchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const activeGeocodeReqId = useRef(0);
  const sessionTokenRef = useRef<string>('');
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const onAddressResolvedRef = useRef(onAddressResolved);
  onAddressResolvedRef.current = onAddressResolved;

  const googleMapsApiKey = getBrowserGoogleMapsKey();

  const getOrCreateSessionToken = () => {
    if (!sessionTokenRef.current) {
      sessionTokenRef.current =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `cust_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    }
    return sessionTokenRef.current;
  };

  const rotateSessionToken = () => {
    sessionTokenRef.current = '';
  };

  useEffect(() => {
    return () => {
      if (stopGeoWatchRef.current) {
        stopGeoWatchRef.current();
        stopGeoWatchRef.current = null;
      }
      if (watchTimeoutRef.current) clearTimeout(watchTimeoutRef.current);
      if (pinGeocodeDebounceRef.current) clearTimeout(pinGeocodeDebounceRef.current);
      if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    };
  }, []);

  // Sync internal state when external props change
  useEffect(() => {
    const formattedLat = latitude !== null && latitude !== undefined ? String(latitude) : '';
    const formattedLng = longitude !== null && longitude !== undefined ? String(longitude) : '';
    setLatInput(formattedLat);
    setLngInput(formattedLng);
  }, [latitude, longitude]);

  const numLat = Number(latInput);
  const numLng = Number(lngInput);
  const hasValidCoords =
    !isNaN(numLat) &&
    !isNaN(numLng) &&
    latInput.trim() !== '' &&
    lngInput.trim() !== '' &&
    numLat >= -90 &&
    numLat <= 90 &&
    numLng >= -180 &&
    numLng <= 180;

  // 1. Load Google Maps JS API via shared browser loader
  useEffect(() => {
    if (!showMap || typeof window === 'undefined' || !googleMapsApiKey) return;
    let cancelled = false;
    loadGoogleMapsBrowserApi()
      .then(() => {
        if (!cancelled) {
          setMapsLoaded(true);
          setMapLoadError(false);
          setMapAuthError(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message.toLowerCase() : '';
          if (msg.includes('authentication')) setMapAuthError(true);
          else setMapLoadError(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [showMap, googleMapsApiKey, mapLoadAttempt]);

  // 2. Initialize Google Map once loaded & shown
  useEffect(() => {
    if (!showMap || !mapsLoaded || !mapContainerRef.current || !window.google?.maps) return;
    if (mapInstanceRef.current) return;

    const google = window.google;
    const INDIA_CENTER = { lat: 20.5937, lng: 78.9629 };
    const centerLat = hasValidCoords ? numLat : INDIA_CENTER.lat;
    const centerLng = hasValidCoords ? numLng : INDIA_CENTER.lng;

    const map = new google.maps.Map(mapContainerRef.current, {
      center: { lat: centerLat, lng: centerLng },
      zoom: hasValidCoords ? 18 : 5,
      mapTypeId: mapType,
      styles: mapType === 'roadmap' ? ATLAS_DARK_MAP_STYLES : undefined,
      zoomControl: true,
      streetViewControl: false,
      mapTypeControl: false,
      fullscreenControl: false,
      gestureHandling: 'greedy',
    });

    const triggerResize = () => {
      if (mapInstanceRef.current) {
        google.maps.event.trigger(mapInstanceRef.current, 'resize');
      }
    };
    setTimeout(triggerResize, 250);

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && mapContainerRef.current) {
      resizeObserver = new ResizeObserver(() => triggerResize());
      resizeObserver.observe(mapContainerRef.current);
    }

    const bindDragListener = (m: any) => {
      m.addListener('dragend', () => {
        const pos = m.getPosition();
        if (!pos) return;
        const newLat = pos.lat();
        const newLng = pos.lng();
        handlePinMoved(newLat, newLng);
      });
    };

    let marker: any = null;
    if (hasValidCoords) {
      marker = new google.maps.Marker({
        position: { lat: centerLat, lng: centerLng },
        map,
        draggable: !disabled,
        title: 'Delivery Pin (Drag to entrance)',
        animation: google.maps.Animation.DROP,
      });
      bindDragListener(marker);
    }

    map.addListener('click', (e: any) => {
      if (!e.latLng || disabled) return;
      const newLat = e.latLng.lat();
      const newLng = e.latLng.lng();
      if (!markerRef.current) {
        const newMarker = new google.maps.Marker({
          position: { lat: newLat, lng: newLng },
          map,
          draggable: !disabled,
          title: 'Delivery Pin (Drag to entrance)',
          animation: google.maps.Animation.DROP,
        });
        bindDragListener(newMarker);
        markerRef.current = newMarker;
      } else {
        markerRef.current.setMap(map);
        markerRef.current.setPosition({ lat: newLat, lng: newLng });
      }
      handlePinMoved(newLat, newLng);
    });

    mapInstanceRef.current = map;
    markerRef.current = marker;

    return () => {
      if (resizeObserver) resizeObserver.disconnect();
    };
  }, [showMap, mapsLoaded]);

  useEffect(() => {
    if (!showMap) {
      mapInstanceRef.current = null;
      markerRef.current = null;
      gpsMarkerRef.current = null;
    }
  }, [showMap]);

  useEffect(() => {
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setMapTypeId(mapType);
      mapInstanceRef.current.setOptions?.({
        styles: mapType === 'roadmap' ? ATLAS_DARK_MAP_STYLES : undefined,
      });
    }
  }, [mapType]);

  // 3. Keep Marker & Device GPS Dot synced when coordinates change externally
  useEffect(() => {
    if (!mapInstanceRef.current || !window.google?.maps) return;
    if (isInternalMoveRef.current) {
      isInternalMoveRef.current = false;
      return;
    }

    const google = window.google;
    if (hasValidCoords) {
      const pos = { lat: numLat, lng: numLng };
      if (!markerRef.current) {
        const newMarker = new google.maps.Marker({
          position: pos,
          map: mapInstanceRef.current,
          draggable: !disabled,
          title: 'Delivery Pin (Drag to entrance)',
          animation: google.maps.Animation.DROP,
        });
        newMarker.addListener('dragend', () => {
          const mPos = newMarker.getPosition();
          if (!mPos) return;
          handlePinMoved(mPos.lat(), mPos.lng());
        });
        markerRef.current = newMarker;
      } else {
        markerRef.current.setMap(mapInstanceRef.current);
        markerRef.current.setPosition(pos);
      }
      mapInstanceRef.current.panTo(pos);
      if (mapInstanceRef.current.getZoom() < 16) {
        mapInstanceRef.current.setZoom(18);
      }
    } else if (markerRef.current) {
      markerRef.current.setMap(null);
    }

    // Device GPS dot (kept visually independent from the user's selected delivery pin)
    if (deviceCoords) {
      if (!gpsMarkerRef.current) {
        gpsMarkerRef.current = new google.maps.Marker({
          position: deviceCoords,
          map: mapInstanceRef.current,
          icon: {
            path: google.maps.SymbolPath.CIRCLE,
            scale: 6,
            fillColor: '#3B82F6',
            fillOpacity: 1,
            strokeColor: '#FFFFFF',
            strokeWeight: 2,
          },
          title: 'Reported Device GPS Position',
          zIndex: 1,
        });
      } else {
        gpsMarkerRef.current.setMap(mapInstanceRef.current);
        gpsMarkerRef.current.setPosition(deviceCoords);
      }
    } else if (gpsMarkerRef.current) {
      gpsMarkerRef.current.setMap(null);
    }
  }, [numLat, numLng, hasValidCoords, deviceCoords, disabled]);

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

  const handlePinMoved = (lat: number, lng: number) => {
    // Preserve manually selected pin independently from live GPS watcher
    stopGpsWatch();
    const nowIso = new Date().toISOString();
    isInternalMoveRef.current = true;
    setLatInput(String(lat));
    setLngInput(String(lng));
    setLocationSource('MAP_PIN_SELECTED');
    setAccuracyMeters(null);
    setPlaceId('');
    setLastUpdatedAt(nowIso);
    setGeoError(null);
    onChangeRef.current({ latitude: lat, longitude: lng });

    if (pinGeocodeDebounceRef.current) clearTimeout(pinGeocodeDebounceRef.current);
    const reqId = ++activeGeocodeReqId.current;
    pinGeocodeDebounceRef.current = setTimeout(() => {
      resolveAddress(lat, lng, reqId, 'MAP_PIN_SELECTED', null, nowIso);
    }, 300);
  };

  // Reverse geocodes exact coordinates via authoritative backend Google Geocoding + Roads API service
  const resolveAddress = async (
    lat: number,
    lng: number,
    reqId: number,
    source: CustomerResolvedLocation['locationSource'],
    acc: number | null,
    updatedIso: string,
    placeSupplemental?: Partial<CustomerResolvedLocation>
  ) => {
    try {
      const res = await fetch('/api/locations/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          latitude: lat,
          longitude: lng,
          accuracyMeters: acc,
          locationSource: source,
          source: 'CUSTOMER_WEB',
          platform: 'WEB',
          timestamp: updatedIso,
          placeId: placeSupplemental?.placeId || undefined,
          userRole: 'CUSTOMER',
        }),
      });
      if (!res.ok) {
        if (reqId === activeGeocodeReqId.current) {
          setGeoError('Unable to resolve address from Google Geocoding right now. Please enter fields manually.');
        }
        return;
      }
      const data = await res.json();
      if (reqId !== activeGeocodeReqId.current) return;

      const loc = data?.resolvedLocation;
      const geocodeStatus = data?.geocodeStatus || loc?.geocodeStatus;
      const geocodeError = data?.geocodeError || loc?.geocodeError;

      if (geocodeStatus && geocodeStatus !== 'OK' && !loc) {
        setGeoError(
          geocodeError ||
            'Google Geocoding could not resolve an address for these coordinates. Please fill address fields manually.'
        );
        return;
      }

      if (loc) {
        const finalPlaceId = placeSupplemental?.placeId || loc.placeId;
        if (finalPlaceId) setPlaceId(finalPlaceId);
        setGeoError(null);
        if (onAddressResolvedRef.current) {
          const preferPlace = source === 'ADDRESS_SEARCHED' && Boolean(placeSupplemental);
          onAddressResolvedRef.current({
            doorNo: (preferPlace ? placeSupplemental?.doorNo : undefined) || loc.doorNo || placeSupplemental?.doorNo,
            buildingName: (preferPlace ? placeSupplemental?.buildingName : undefined) || loc.buildingName || placeSupplemental?.buildingName,
            street: (preferPlace ? placeSupplemental?.street : undefined) || loc.street || loc.nearestRoadName || placeSupplemental?.street,
            cross: (preferPlace ? placeSupplemental?.cross : undefined) || loc.cross || placeSupplemental?.cross,
            area: (preferPlace ? placeSupplemental?.area : undefined) || loc.area || loc.serviceArea || placeSupplemental?.area,
            sublocality: (preferPlace ? placeSupplemental?.sublocality : undefined) || loc.sublocality || placeSupplemental?.sublocality,
            landmark: (preferPlace ? placeSupplemental?.landmark : undefined) || loc.landmark || placeSupplemental?.landmark,
            nearestRoadName: loc.nearestRoadName,
            addressLine1: (preferPlace ? placeSupplemental?.addressLine1 : undefined) || loc.addressLine1 || loc.street || placeSupplemental?.addressLine1,
            addressLine2: (preferPlace ? placeSupplemental?.addressLine2 : undefined) || loc.addressLine2 || loc.area || placeSupplemental?.addressLine2,
            city: (preferPlace ? placeSupplemental?.city : undefined) || loc.city || placeSupplemental?.city,
            district: (preferPlace ? placeSupplemental?.district : undefined) || loc.district || placeSupplemental?.district,
            state: (preferPlace ? placeSupplemental?.state : undefined) || loc.state || placeSupplemental?.state,
            postalCode: (preferPlace ? placeSupplemental?.postalCode : undefined) || loc.postalCode || placeSupplemental?.postalCode,
            country: (preferPlace ? placeSupplemental?.country : undefined) || loc.country || placeSupplemental?.country,
            formattedAddress: (preferPlace ? placeSupplemental?.formattedAddress : undefined) || loc.formattedAddress || placeSupplemental?.formattedAddress,
            placeId: finalPlaceId,
            geocodeStatus,
            geocodeError,
            locationSource: source,
            accuracyMeters: acc,
            lastLocationUpdatedAt: updatedIso,
            forceReplace: placeSupplemental?.forceReplace ?? false,
          });
        }
        setGeoSuccess(
          source === 'ADDRESS_SEARCHED'
            ? 'Place located and reverse-geocoded. Drag pin to fine-tune entrance or edit fields below.'
            : 'Pin coordinates updated. Review address fields below before saving.'
        );
      }
    } catch {
      if (reqId === activeGeocodeReqId.current) {
        setGeoError('Network error while resolving coordinates. Selected pin coordinates are preserved.');
      }
    }
  };

  // High-accuracy GPS acquisition using watchPosition + getCurrentPosition with timestamp & accuracy checks
  const handleUseCurrentLocation = () => {
    setGeoError(null);
    setGeoSuccess(null);
    stopGpsWatch();

    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGeoError('Geolocation is not supported in this browser. Please search or enter your address manually.');
      return;
    }

    setIsLocating(true);
    let bestAcc = Infinity;
    let hasCentredOnce = false;
    let lastGeocodedKey = '';

    const stopWatch = startAccurateGeolocationWatch({
      enableHighAccuracy: true,
      timeoutMs: 15000,
      maxCacheAgeMs: 15000,
      onFix: (fix) => {
        const { latitude: lat, longitude: lng, accuracyMeters: acc, timestamp } = fix;
        const nowIso = new Date(timestamp || Date.now()).toISOString();
        setDeviceCoords({ lat, lng });

        const improved = (acc ?? Infinity) < bestAcc || !hasCentredOnce;
        if (improved) {
          if (acc !== null) bestAcc = acc;
          const src = acc !== null && acc <= 20 ? 'GPS_DETECTED' : 'GPS_APPROXIMATE';
          setAccuracyMeters(acc);
          setLocationSource(src);
          setLastUpdatedAt(nowIso);
          setPlaceId('');
          isInternalMoveRef.current = true;
          setLatInput(String(lat));
          setLngInput(String(lng));
          onChangeRef.current({ latitude: lat, longitude: lng });

          if (mapInstanceRef.current) {
            mapInstanceRef.current.panTo({ lat, lng });
            if (!hasCentredOnce || (mapInstanceRef.current.getZoom?.() ?? 0) < 16) {
              mapInstanceRef.current.setZoom(18);
            }
            if (markerRef.current) {
              markerRef.current.setMap(mapInstanceRef.current);
              markerRef.current.setPosition({ lat, lng });
            }
          }
          hasCentredOnce = true;

          const coordKey = `${lat.toFixed(5)},${lng.toFixed(5)}`;
          if (coordKey !== lastGeocodedKey) {
            lastGeocodedKey = coordKey;
            const reqId = ++activeGeocodeReqId.current;
            resolveAddress(lat, lng, reqId, src, acc, nowIso);
          }

          if (acc !== null && acc > 30) {
            setGeoSuccess(
              `Device reported ±${acc}m GPS accuracy (coarse signal). Drag the pin or search to set your exact entrance.`
            );
          } else if (acc !== null) {
            setGeoSuccess(`GPS fix acquired (reported accuracy ±${acc}m). Drag pin if you need to adjust.`);
          } else {
            setGeoSuccess('Device GPS location acquired. Confirm pin position on the map.');
          }
        }

        if (acc !== null && acc <= 15) {
          stopGpsWatch();
        }
      },
      onError: (message) => {
        stopGpsWatch();
        setGeoError(message);
      },
    });

    stopGeoWatchRef.current = stopWatch;
    watchTimeoutRef.current = setTimeout(() => {
      stopGpsWatch();
      if (!hasCentredOnce) {
        setGeoError('Timed out waiting for a fresh GPS reading. Retry GPS or place your pin manually.');
      }
    }, 20000);
  };

  // Places Autocomplete (New) search with session token
  const handleSearchChange = (q: string) => {
    setSearchQuery(q);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    if (q.trim().length < 2) {
      setSearchResults([]);
      setShowSearchResults(false);
      return;
    }

    setIsSearching(true);
    searchDebounceRef.current = setTimeout(async () => {
      try {
        // Primary: Browser Places API (New) using NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
        const browserSuggestions = await searchPlacesBrowserNew(q, {
          lat: hasValidCoords ? numLat : undefined,
          lng: hasValidCoords ? numLng : undefined,
        });
        if (browserSuggestions && browserSuggestions.length > 0) {
          setSearchResults(browserSuggestions);
          setShowSearchResults(true);
          return;
        }

        // Fallback: Backend Places / Geocoding search proxy
        const sessionToken = getOrCreateSessionToken();
        const params = new URLSearchParams({ q, sessionToken });
        if (hasValidCoords) {
          params.set('lat', String(numLat));
          params.set('lng', String(numLng));
        }
        const res = await fetch(`/api/locations/search?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setSearchResults(data.results || []);
          setShowSearchResults(true);
        }
      } catch {
        setSearchResults([]);
      } finally {
        setIsSearching(false);
      }
    }, 350);
  };

  const handleSelectSearchResult = async (r: any) => {
    stopGpsWatch();
    setShowSearchResults(false);
    setSearchQuery(r.formattedAddress || r.mainText || r.street || '');
    const nowIso = new Date().toISOString();

    if (r.rawPrediction || (r.isGooglePlace && r.placeId)) {
      try {
        let place: any = r.rawPrediction ? await fetchPlaceDetailsBrowserNew(r) : null;
        if (!place && r.placeId) {
          const sessionToken = getOrCreateSessionToken();
          const params = new URLSearchParams({
            placeId: r.placeId,
            sessionToken,
            userRole: 'CUSTOMER',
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
          isInternalMoveRef.current = true;
          setLatInput(String(lat));
          setLngInput(String(lng));
          setAccuracyMeters(null);
          setLocationSource('ADDRESS_SEARCHED');
          setPlaceId(place.placeId || r.placeId);
          setLastUpdatedAt(nowIso);
          onChangeRef.current({ latitude: lat, longitude: lng });

          if (mapInstanceRef.current) {
            mapInstanceRef.current.panTo({ lat, lng });
            mapInstanceRef.current.setZoom(18);
            if (markerRef.current) {
              markerRef.current.setMap(mapInstanceRef.current);
              markerRef.current.setPosition({ lat, lng });
            }
          }

          // Always reverse-geocode the selected coordinates via backend Geocoding API + Roads API
          const reqId = ++activeGeocodeReqId.current;
          await resolveAddress(lat, lng, reqId, 'ADDRESS_SEARCHED', null, nowIso, {
            doorNo: place.doorNo,
            buildingName: place.buildingName,
            street: place.street,
            cross: place.cross,
            area: place.area,
            sublocality: place.sublocality,
            landmark: place.landmark,
            addressLine1: place.addressLine1 || place.street,
            addressLine2: place.addressLine2 || place.area,
            city: place.city,
            district: place.district,
            state: place.state,
            postalCode: place.postalCode,
            country: place.country,
            formattedAddress: place.formattedAddress,
            placeId: place.placeId || r.placeId,
            forceReplace: true,
          });
          return;
        }
      } catch {
        rotateSessionToken();
      }
    }

    if (r.latitude != null && r.longitude != null) {
      const lat = Number(r.latitude);
      const lng = Number(r.longitude);
      isInternalMoveRef.current = true;
      setLatInput(String(lat));
      setLngInput(String(lng));
      setLocationSource('ADDRESS_SEARCHED');
      setAccuracyMeters(null);
      if (r.placeId) setPlaceId(r.placeId);
      setLastUpdatedAt(nowIso);
      onChangeRef.current({ latitude: lat, longitude: lng });

      if (mapInstanceRef.current) {
        mapInstanceRef.current.panTo({ lat, lng });
        mapInstanceRef.current.setZoom(18);
      }

      const reqId = ++activeGeocodeReqId.current;
      await resolveAddress(lat, lng, reqId, 'ADDRESS_SEARCHED', null, nowIso, {
        doorNo: r.doorNo,
        buildingName: r.buildingName,
        street: r.street,
        cross: r.cross,
        area: r.area,
        sublocality: r.sublocality,
        landmark: r.landmark,
        addressLine1: r.addressLine1 || r.street,
        addressLine2: r.addressLine2 || r.area,
        city: r.city,
        district: r.district,
        state: r.state,
        postalCode: r.postalCode,
        country: r.country,
        formattedAddress: r.formattedAddress,
        placeId: r.placeId,
        forceReplace: true,
      });
    }
  };

  const handleClear = () => {
    setLatInput('');
    setLngInput('');
    setAccuracyMeters(null);
    setDeviceCoords(null);
    setPlaceId('');
    setLastUpdatedAt(null);
    setLocationSource('MANUALLY_ENTERED');
    setGeoError(null);
    setGeoSuccess(null);
    onChangeRef.current({ latitude: null, longitude: null });
  };

  return (
    <div className={`rounded-2xl border border-white/10 bg-zinc-950/40 p-4 backdrop-blur-md space-y-3.5 ${className}`}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/5 pb-2.5">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <MapPin className="h-4 w-4 text-purple-400 shrink-0" />
            <h4 className="text-xs font-bold text-white tracking-wide uppercase">
              Delivery Map &amp; Entrance Location
            </h4>
          </div>
          <p className="text-[11px] text-white/50">{helperText}</p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowMap(!showMap)}
            className="h-8 text-[11px] border-white/10 hover:border-white/20 text-white/80 hover:text-white bg-white/5 gap-1.5 cursor-pointer"
          >
            <Compass className="h-3.5 w-3.5 text-purple-400" />
            <span>{showMap ? 'Hide Map' : 'Show Map'}</span>
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={isLocating ? stopGpsWatch : handleUseCurrentLocation}
            disabled={disabled}
            className="h-8 text-[11px] border-purple-500/30 hover:border-purple-500/50 text-purple-300 hover:text-purple-200 bg-purple-500/10 hover:bg-purple-500/20 gap-1.5 cursor-pointer"
          >
            {isLocating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Stop GPS</span>
              </>
            ) : (
              <>
                <Crosshair className="h-3.5 w-3.5 text-purple-400" />
                <span>Use Current Location</span>
              </>
            )}
          </Button>

          {hasValidCoords && !disabled && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={handleClear}
              className="h-8 text-[11px] px-2 text-white/50 hover:text-white hover:bg-white/5 cursor-pointer"
              title="Clear coordinates"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>

      {/* Places Autocomplete (New) Search Bar */}
      <div className="relative">
        <div className="relative">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-white/30 pointer-events-none" />
          <Input
            placeholder="Search building, apartment, street, cross road, landmark or area..."
            value={searchQuery}
            onChange={(e) => handleSearchChange(e.target.value)}
            className="pl-9 pr-8 h-9 text-xs bg-zinc-900/80 border-white/10"
            disabled={disabled}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchResults([]);
                setShowSearchResults(false);
              }}
              className="absolute right-2.5 top-2.5 text-white/40 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        {showSearchResults && (
          <div className="absolute z-30 mt-1 w-full rounded-xl border border-white/15 bg-zinc-900/98 shadow-2xl backdrop-blur-xl overflow-hidden max-h-56 overflow-y-auto">
            {isSearching ? (
              <div className="p-3 text-center text-xs text-white/40 flex items-center justify-center gap-2">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-purple-400" /> Searching Google Places...
              </div>
            ) : searchResults.length === 0 ? (
              <div className="p-3 text-center text-xs text-white/40">No matching addresses found.</div>
            ) : (
              searchResults.map((res, i) => (
                <button
                  key={res.placeId || i}
                  type="button"
                  onClick={() => handleSelectSearchResult(res)}
                  className="w-full text-left p-2.5 text-xs text-white/80 hover:bg-white/10 hover:text-white border-b border-white/5 last:border-0 flex items-start gap-2.5 transition-colors cursor-pointer"
                >
                  <MapPin className="h-3.5 w-3.5 text-purple-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="font-semibold text-white truncate">
                      {res.mainText || res.street || res.area || res.city || res.formattedAddress}
                    </p>
                    <p className="text-[11px] text-white/50 line-clamp-1">
                      {res.secondaryText || res.formattedAddress}
                    </p>
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      {/* Interactive Google Map Panel */}
      {showMap && (
        <div className="rounded-xl border border-white/10 overflow-hidden bg-zinc-900 relative">
          <div ref={mapContainerRef} style={{ width: '100%', height: '250px', minHeight: '250px' }} />

          {(!googleMapsApiKey || mapAuthError || mapLoadError) && (
            <div className="absolute inset-0 bg-zinc-950/90 p-4 flex flex-col items-center justify-center text-center z-20 space-y-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-400" />
              <p className="text-xs font-semibold text-white">
                {!googleMapsApiKey
                  ? 'Google Maps Browser Key Not Configured'
                  : mapAuthError
                  ? 'Google Maps API Key Rejected'
                  : 'Unable to Load Google Maps'}
              </p>
              <p className="text-[11px] text-white/60 max-w-sm">
                You can still search above, use GPS, or enter coordinates and address fields manually.
              </p>
              {googleMapsApiKey && (
                <button
                  type="button"
                  onClick={() => {
                    resetGoogleMapsLoader();
                    setMapAuthError(false);
                    setMapLoadError(false);
                    setMapsLoaded(false);
                    setMapLoadAttempt((n) => n + 1);
                  }}
                  className="px-3 py-1 rounded-lg bg-purple-600/80 hover:bg-purple-600 text-[11px] font-semibold text-white cursor-pointer"
                >
                  Retry Loading Map
                </button>
              )}
            </div>
          )}

          {/* Top-right Map Type Toggle */}
          {mapsLoaded && !mapAuthError && !mapLoadError && (
            <div className="absolute top-2.5 right-2.5 z-10 flex gap-1.5">
              <button
                type="button"
                onClick={() => setMapType((t) => (t === 'roadmap' ? 'satellite' : 'roadmap'))}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950/85 hover:bg-zinc-900 border border-white/15 text-[11px] text-white font-medium shadow-md backdrop-blur-md cursor-pointer"
              >
                <Layers className="h-3 w-3 text-purple-400" />
                <span>{mapType === 'roadmap' ? 'Satellite' : 'Roadmap'}</span>
              </button>
            </div>
          )}

          {/* Compact Bottom-left Pin Status */}
          <div className="absolute bottom-2.5 left-2.5 z-10 pointer-events-none">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/80 backdrop-blur-md text-[10px] text-white/85 border border-white/10">
              <span>
                {accuracyMeters !== null && accuracyMeters > 0
                  ? `GPS ±${Math.round(accuracyMeters)}m${accuracyMeters > 30 ? ' — drag pin to exact entrance' : ''}`
                  : hasValidCoords
                  ? 'Drag pin or tap map to adjust entrance'
                  : 'Search address, use GPS, or tap map to place pin'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Feedback Messages */}
      {geoError && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-red-500/20 bg-red-500/10 text-xs text-red-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{geoError}</span>
          </div>
          <button
            type="button"
            onClick={handleUseCurrentLocation}
            disabled={isLocating || disabled}
            className="text-[11px] font-semibold px-2 py-0.5 rounded bg-red-500/20 hover:bg-red-500/30 text-white cursor-pointer"
          >
            Retry GPS
          </button>
        </div>
      )}

      {geoSuccess && (
        <div className="flex items-center gap-2 p-2.5 rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{geoSuccess}</span>
        </div>
      )}

      {/* Metadata Summary (Coordinates separated from editable address fields) */}
      <div className="grid grid-cols-2 gap-3 pt-1">
        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-white/60">Latitude</label>
          <Input
            value={latInput}
            onChange={(e) => {
              setLatInput(e.target.value);
              setLocationSource('MANUALLY_ENTERED');
              setPlaceId('');
              setAccuracyMeters(null);
              const n = Number(e.target.value);
              if (!isNaN(n) && e.target.value.trim() !== '') {
                onChangeRef.current({ latitude: n, longitude: !isNaN(numLng) && lngInput.trim() !== '' ? numLng : null });
              }
            }}
            placeholder="e.g. 12.288200"
            className="h-8 text-xs bg-zinc-900/60 font-mono"
            disabled={disabled}
          />
        </div>

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-white/60">Longitude</label>
          <Input
            value={lngInput}
            onChange={(e) => {
              setLngInput(e.target.value);
              setLocationSource('MANUALLY_ENTERED');
              setPlaceId('');
              setAccuracyMeters(null);
              const n = Number(e.target.value);
              if (!isNaN(n) && e.target.value.trim() !== '') {
                onChangeRef.current({ latitude: !isNaN(numLat) && latInput.trim() !== '' ? numLat : null, longitude: n });
              }
            }}
            placeholder="e.g. 76.626400"
            className="h-8 text-xs bg-zinc-900/60 font-mono"
            disabled={disabled}
          />
        </div>
      </div>

      {(placeId || lastUpdatedAt) && (
        <div className="flex flex-wrap items-center gap-3 text-[10px] text-white/40 font-mono">
          <span>Source: {locationSource}</span>
          {placeId && <span className="truncate max-w-[220px]">Place ID: {placeId}</span>}
          {lastUpdatedAt && <span>Updated: {new Date(lastUpdatedAt).toLocaleTimeString()}</span>}
        </div>
      )}
    </div>
  );
}
