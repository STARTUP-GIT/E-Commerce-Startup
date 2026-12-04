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
  fetchPlaceDetailsBrowserNew,
  getBrowserGoogleMapsKey,
  loadGoogleMapsBrowserApi,
  searchPlacesBrowserNew,
} from '@/lib/googleMaps';

export interface CustomerResolvedLocation {
  doorNo?: string;
  buildingName?: string;
  street?: string;
  cross?: string;
  area?: string;
  landmark?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  formattedAddress?: string;
  placeId?: string;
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
  const [mapType, setMapType] = useState<'roadmap' | 'satellite'>('roadmap');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [showSearchResults, setShowSearchResults] = useState(false);

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const gpsMarkerRef = useRef<any>(null);
  const circleRef = useRef<any>(null);
  const isInternalMoveRef = useRef(false);
  const searchDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const pinGeocodeDebounceRef = useRef<NodeJS.Timeout | null>(null);
  const watchIdRef = useRef<number | null>(null);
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
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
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
  }, [showMap, googleMapsApiKey]);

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
        const newLat = Number(pos.lat().toFixed(6));
        const newLng = Number(pos.lng().toFixed(6));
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
      const newLat = Number(e.latLng.lat().toFixed(6));
      const newLng = Number(e.latLng.lng().toFixed(6));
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
      circleRef.current = null;
    }
  }, [showMap]);

  useEffect(() => {
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setMapTypeId(mapType);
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
          handlePinMoved(Number(mPos.lat().toFixed(6)), Number(mPos.lng().toFixed(6)));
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

    // Device GPS dot & circle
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

      if (circleRef.current) {
        circleRef.current.setMap(null);
        circleRef.current = null;
      }
      if (accuracyMeters && accuracyMeters > 0) {
        const color = accuracyMeters > 30 ? '#EF4444' : accuracyMeters > 15 ? '#F59E0B' : '#10B981';
        circleRef.current = new google.maps.Circle({
          map: mapInstanceRef.current,
          center: deviceCoords,
          radius: accuracyMeters,
          strokeColor: color,
          strokeOpacity: 0.75,
          strokeWeight: 1.5,
          fillColor: color,
          fillOpacity: 0.12,
        });
      }
    }
  }, [numLat, numLng, hasValidCoords, deviceCoords, accuracyMeters, disabled]);

  const handlePinMoved = (lat: number, lng: number) => {
    const nowIso = new Date().toISOString();
    isInternalMoveRef.current = true;
    setLatInput(String(lat));
    setLngInput(String(lng));
    setLocationSource('MAP_PIN_SELECTED');
    setAccuracyMeters(null);
    setPlaceId('');
    setLastUpdatedAt(nowIso);
    onChangeRef.current({ latitude: lat, longitude: lng });

    if (pinGeocodeDebounceRef.current) clearTimeout(pinGeocodeDebounceRef.current);
    const reqId = ++activeGeocodeReqId.current;
    pinGeocodeDebounceRef.current = setTimeout(() => {
      resolveAddress(lat, lng, reqId, 'MAP_PIN_SELECTED', null, nowIso);
    }, 350);
  };

  // Reverse geocodes coordinates via authoritative backend service
  const resolveAddress = async (
    lat: number,
    lng: number,
    reqId: number,
    source: CustomerResolvedLocation['locationSource'],
    acc: number | null,
    updatedIso: string
  ) => {
    try {
      const res = await fetch('/api/locations/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ latitude: lat, longitude: lng, userRole: 'CUSTOMER' }),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (reqId !== activeGeocodeReqId.current) return;

      const loc = data?.resolvedLocation;
      if (loc) {
        if (loc.placeId) setPlaceId(loc.placeId);
        if (onAddressResolvedRef.current) {
          onAddressResolvedRef.current({
            doorNo: loc.doorNo,
            buildingName: loc.buildingName,
            street: loc.street,
            cross: loc.cross,
            area: loc.area || loc.serviceArea,
            landmark: loc.landmark,
            addressLine1: loc.addressLine1 || loc.street,
            addressLine2: loc.addressLine2 || loc.area,
            city: loc.city || loc.district,
            district: loc.district || loc.city,
            state: loc.state,
            postalCode: loc.postalCode,
            formattedAddress: loc.formattedAddress,
            placeId: loc.placeId,
            locationSource: source,
            accuracyMeters: acc,
            lastLocationUpdatedAt: updatedIso,
            forceReplace: false,
          });
        }
        setGeoSuccess('Pin coordinates updated. Review address fields below before saving.');
      }
    } catch {
      // Keep selected coordinates on network failure
    }
  };

  // High-accuracy GPS acquisition with stale-reading rejection and poor-accuracy retry
  const handleUseCurrentLocation = () => {
    setGeoError(null);
    setGeoSuccess(null);

    if (typeof window === 'undefined' || !navigator.geolocation) {
      setGeoError('Geolocation is not supported in this browser. Please search or enter your address manually.');
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    if (watchTimeoutRef.current) clearTimeout(watchTimeoutRef.current);

    setIsLocating(true);
    let bestAcc = Infinity;
    let hasFresh = false;

    const processPosition = (pos: GeolocationPosition) => {
      if (pos.timestamp && Date.now() - pos.timestamp > 30000) {
        return; // Reject stale GPS reading
      }
      hasFresh = true;
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const rawAcc = pos.coords.accuracy;
      const acc = typeof rawAcc === 'number' && Number.isFinite(rawAcc) && rawAcc > 0 ? Math.round(rawAcc) : null;
      const nowIso = new Date(pos.timestamp || Date.now()).toISOString();

      setDeviceCoords({ lat, lng });

      if ((acc ?? Infinity) < bestAcc || !hasValidCoords) {
        bestAcc = acc ?? Infinity;
        const src = acc !== null && acc <= 15 ? 'GPS_DETECTED' : 'GPS_APPROXIMATE';
        setAccuracyMeters(acc);
        setLocationSource(src);
        setLastUpdatedAt(nowIso);
        setPlaceId('');
        setLatInput(String(lat));
        setLngInput(String(lng));
        onChangeRef.current({ latitude: lat, longitude: lng });

        if (mapInstanceRef.current) {
          mapInstanceRef.current.panTo({ lat, lng });
          mapInstanceRef.current.setZoom(18);
          if (markerRef.current) {
            markerRef.current.setMap(mapInstanceRef.current);
            markerRef.current.setPosition({ lat, lng });
          }
        }

        const reqId = ++activeGeocodeReqId.current;
        resolveAddress(lat, lng, reqId, src, acc, nowIso);

        if (acc !== null && acc > 30) {
          setGeoSuccess(`Device reported ±${acc}m GPS accuracy. Drag the pin or search to adjust to your exact entrance.`);
        } else if (acc !== null) {
          setGeoSuccess(`Device GPS acquired (±${acc}m). Confirm entrance pin on the map.`);
        } else {
          setGeoSuccess('Device GPS location acquired. Confirm entrance pin on the map.');
        }
      }

      if (acc !== null && acc <= 15 && watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
        if (watchTimeoutRef.current) clearTimeout(watchTimeoutRef.current);
        setIsLocating(false);
      }
    };

    const handleGpsError = (err: GeolocationPositionError) => {
      setIsLocating(false);
      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
      if (err.code === err.PERMISSION_DENIED) {
        setGeoError('Location permission denied. Search your address above or place the pin manually on the map.');
      } else if (err.code === err.POSITION_UNAVAILABLE) {
        setGeoError('GPS signal unavailable on this device. Please search or place the pin manually.');
      } else if (err.code === err.TIMEOUT) {
        setGeoError('Location request timed out. Please retry GPS or search your address manually.');
      } else {
        setGeoError('Failed to retrieve current location.');
      }
    };

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        processPosition(pos);
        const rawAcc = pos.coords.accuracy;
        const isStale = Boolean(pos.timestamp && Date.now() - pos.timestamp > 30000);
        if (isStale || !rawAcc || rawAcc > 30) {
          watchIdRef.current = navigator.geolocation.watchPosition(processPosition, () => {}, {
            enableHighAccuracy: true,
            maximumAge: 0,
          });
          watchTimeoutRef.current = setTimeout(() => {
            if (watchIdRef.current !== null) {
              navigator.geolocation.clearWatch(watchIdRef.current);
              watchIdRef.current = null;
            }
            setIsLocating(false);
            if (!hasFresh) {
              setGeoError('Only stale GPS readings were received. Please retry or search your address manually.');
            }
          }, 12000);
        } else {
          setIsLocating(false);
        }
      },
      handleGpsError,
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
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
          const lat = Number(place.latitude.toFixed(6));
          const lng = Number(place.longitude.toFixed(6));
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

          if (onAddressResolvedRef.current) {
            onAddressResolvedRef.current({
              doorNo: place.doorNo,
              buildingName: place.buildingName,
              street: place.street,
              cross: place.cross,
              area: place.area,
              landmark: place.landmark,
              addressLine1: place.addressLine1 || place.street,
              addressLine2: place.addressLine2 || place.area,
              city: place.city || place.district,
              district: place.district || place.city,
              state: place.state,
              postalCode: place.postalCode,
              formattedAddress: place.formattedAddress,
              placeId: place.placeId || r.placeId,
              locationSource: 'ADDRESS_SEARCHED',
              accuracyMeters: null,
              lastLocationUpdatedAt: nowIso,
              forceReplace: true,
            });
          }
          setGeoSuccess('Place selected. Drag the pin if needed to fine-tune your entrance.');
          return;
        }
      } catch {
        rotateSessionToken();
      }
    }

    if (r.latitude && r.longitude) {
      const lat = Number(Number(r.latitude).toFixed(6));
      const lng = Number(Number(r.longitude).toFixed(6));
      setLatInput(String(lat));
      setLngInput(String(lng));
      setLocationSource('ADDRESS_SEARCHED');
      setAccuracyMeters(null);
      if (r.placeId) setPlaceId(r.placeId);
      setLastUpdatedAt(nowIso);
      onChangeRef.current({ latitude: lat, longitude: lng });

      if (onAddressResolvedRef.current) {
        onAddressResolvedRef.current({
          doorNo: r.doorNo,
          buildingName: r.buildingName,
          street: r.street,
          cross: r.cross,
          area: r.area,
          landmark: r.landmark,
          addressLine1: r.addressLine1 || r.street,
          addressLine2: r.addressLine2 || r.area,
          city: r.city || r.district,
          district: r.district || r.city,
          state: r.state,
          postalCode: r.postalCode,
          formattedAddress: r.formattedAddress,
          placeId: r.placeId,
          locationSource: 'ADDRESS_SEARCHED',
          accuracyMeters: null,
          lastLocationUpdatedAt: nowIso,
          forceReplace: true,
        });
      }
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
            onClick={handleUseCurrentLocation}
            disabled={disabled || isLocating}
            className="h-8 text-[11px] border-purple-500/30 hover:border-purple-500/50 text-purple-300 hover:text-purple-200 bg-purple-500/10 hover:bg-purple-500/20 gap-1.5 cursor-pointer"
          >
            {isLocating ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Locating...</span>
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
            <div className="absolute inset-0 bg-zinc-950/90 p-4 flex flex-col items-center justify-center text-center z-20 space-y-2">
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

          {/* Compact Bottom-left Accuracy / Pin Status */}
          <div className="absolute bottom-2.5 left-2.5 z-10 pointer-events-none">
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/80 backdrop-blur-md text-[10px] text-white/90 border border-white/10">
              {accuracyMeters !== null && accuracyMeters > 0 ? (
                <>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      accuracyMeters <= 15 ? 'bg-emerald-400' : accuracyMeters <= 30 ? 'bg-amber-400' : 'bg-rose-400'
                    }`}
                  />
                  <span>
                    Device GPS: ±{Math.round(accuracyMeters)}m
                    {accuracyMeters > 30 ? ' · drag pin to exact entrance' : ''}
                  </span>
                </>
              ) : (
                <span>
                  {hasValidCoords
                    ? 'Drag pin or tap map to set exact building entrance'
                    : 'Search address, use GPS, or tap map to drop pin'}
                </span>
              )}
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
