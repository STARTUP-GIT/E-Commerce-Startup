/**
 * Reusable Browser Google Maps JavaScript API & Places API (New) Loader
 * Uses ONLY NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (HTTP-referrer restricted browser key).
 * Reverse geocoding, Routes, and Roads APIs ALWAYS run through the backend server key.
 */

export interface GoogleMapsApiNamespace {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
    Polyline: new (opts: Record<string, unknown>) => GooglePolylineInstance;
    Circle: new (opts: Record<string, unknown>) => GoogleCircleInstance;
    LatLngBounds: new () => GoogleLatLngBounds;
    SymbolPath: { CIRCLE: unknown };
    Animation: { DROP: unknown; BOUNCE: unknown };
    ControlPosition: Record<string, unknown>;
    Point: new (x: number, y: number) => unknown;
    Size: new (w: number, h: number) => unknown;
    event: { trigger: (target: unknown, evt: string) => void; clearInstanceListeners?: (target: unknown) => void };
    importLibrary?: (lib: string) => Promise<GooglePlacesLibrary>;
    places?: GooglePlacesLibrary;
  };
}

export interface GoogleOverlayInstance {
  setMap: (map: GoogleMapInstance | null) => void;
}

export interface GoogleLatLng {
  lat: () => number;
  lng: () => number;
}

export interface GoogleMapInstance {
  setMapTypeId: (mapType: string) => void;
  fitBounds: (bounds: GoogleLatLngBounds, padding?: number | Record<string, number>) => void;
  setCenter: (center: { lat: number; lng: number }) => void;
  setZoom: (zoom: number) => void;
  getZoom?: () => number | undefined;
  panTo: (center: { lat: number; lng: number }) => void;
  setOptions?: (opts: Record<string, unknown>) => void;
  addListener: (eventName: string, handler: (evt: { latLng?: GoogleLatLng }) => void) => void;
}

export interface GoogleMarkerInstance extends GoogleOverlayInstance {
  setPosition: (pos: { lat: number; lng: number }) => void;
  getPosition: () => GoogleLatLng | null | undefined;
  setAnimation?: (animation: unknown) => void;
  setDraggable?: (draggable: boolean) => void;
  addListener: (eventName: string, handler: () => void) => void;
}

export interface GoogleCircleInstance extends GoogleOverlayInstance {
  setCenter: (center: { lat: number; lng: number }) => void;
  setRadius: (radius: number) => void;
}

export type GooglePolylineInstance = GoogleOverlayInstance;

export interface GoogleLatLngBounds {
  extend: (pt: { lat: number; lng: number }) => void;
}

interface GooglePlacePrediction {
  placeId: string;
  text?: { text?: string };
  mainText?: { text?: string };
  secondaryText?: { text?: string };
  types?: string[];
  toPlace?: () => GooglePlaceObject;
}

interface GooglePlaceObject {
  id?: string;
  displayName?: string | { text?: string };
  formattedAddress?: string;
  location?: { lat: (() => number) | number; lng: (() => number) | number };
  addressComponents?: GoogleAddressComponent[];
  types?: string[];
  fetchFields?: (opts: { fields: string[] }) => Promise<void>;
}

interface GoogleAddressComponent {
  longText?: string;
  long_name?: string;
  types?: string[];
}

interface GooglePlacesLibrary {
  AutocompleteSuggestion?: {
    fetchAutocompleteSuggestions: (
      req: Record<string, unknown>
    ) => Promise<{ suggestions?: Array<{ placePrediction?: GooglePlacePrediction }> }>;
  };
  AutocompleteSessionToken?: new () => unknown;
  Place?: new (opts: { id: string }) => GooglePlaceObject;
}

export interface BrowserPlaceSuggestion {
  placeId: string;
  mainText: string;
  secondaryText: string;
  formattedAddress: string;
  isGooglePlace: true;
  types: string[];
  rawPrediction?: GooglePlacePrediction;
}

export interface BrowserPlaceDetails {
  placeId: string;
  latitude: number;
  longitude: number;
  displayName?: string;
  formattedAddress: string;
  doorNo?: string;
  buildingName?: string;
  street?: string;
  cross?: string;
  area?: string;
  sublocality?: string;
  landmark?: string;
  addressLine1?: string;
  addressLine2?: string;
  city?: string;
  district?: string;
  state?: string;
  postalCode?: string;
  country?: string;
}

declare global {
  interface Window {
    google?: GoogleMapsApiNamespace;
    __atlasMapsLoadPromise?: Promise<GoogleMapsApiNamespace>;
    __atlasMapsAuthFailed?: boolean;
    gm_authFailure?: () => void;
  }
}

export const ATLAS_DARK_MAP_STYLES: Array<Record<string, unknown>> = [
  { elementType: 'geometry', stylers: [{ color: '#0f172a' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#020617' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#cbd5e1' }] },
  {
    featureType: 'administrative.locality',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#e2e8f0' }],
  },
  {
    featureType: 'administrative.neighborhood',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#94a3b8' }],
  },
  {
    featureType: 'poi',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#94a3b8' }],
  },
  {
    featureType: 'poi.park',
    elementType: 'geometry',
    stylers: [{ color: '#0b2520' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry',
    stylers: [{ color: '#1e293b' }],
  },
  {
    featureType: 'road',
    elementType: 'geometry.stroke',
    stylers: [{ color: '#334155' }],
  },
  {
    featureType: 'road',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#e2e8f0' }],
  },
  {
    featureType: 'road.arterial',
    elementType: 'geometry',
    stylers: [{ color: '#334155' }],
  },
  {
    featureType: 'road.highway',
    elementType: 'geometry',
    stylers: [{ color: '#38bdf8' }, { lightness: -45 }],
  },
  {
    featureType: 'road.highway',
    elementType: 'labels.text.fill',
    stylers: [{ color: '#f8fafc' }],
  },
  {
    featureType: 'water',
    elementType: 'geometry',
    stylers: [{ color: '#082f49' }],
  },
];

export function decodeEncodedPolyline(encoded: string): Array<{ lat: number; lng: number }> {
  const path: Array<{ lat: number; lng: number }> = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dlat;

    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dlng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dlng;

    path.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }

  return path;
}

export function resetGoogleMapsLoader(): void {
  if (typeof window === 'undefined') return;
  window.__atlasMapsLoadPromise = undefined;
  window.__atlasMapsAuthFailed = false;
  const existing = document.querySelector<HTMLScriptElement>(
    'script[data-atlas-google-maps="true"], script[src*="maps.googleapis.com/maps/api/js"]'
  );
  if (existing && !window.google?.maps?.Map) {
    existing.remove();
  }
}

export interface GeolocationFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  timestamp: number;
}

export interface AccurateGeolocationWatchOptions {
  onFix: (fix: GeolocationFix) => void;
  onError?: (message: string, code?: number) => void;
  enableHighAccuracy?: boolean;
  timeoutMs?: number;
  maxCacheAgeMs?: number;
}

/**
 * Starts accurate browser location detection using getCurrentPosition + watchPosition.
 * Rejects stale/older cached readings and out-of-order timestamps, and cleans up cleanly.
 */
export function startAccurateGeolocationWatch(options: AccurateGeolocationWatchOptions): () => void {
  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    options.onError?.('Browser geolocation is not supported on this device.');
    return () => {};
  }

  let stopped = false;
  let lastAcceptedTimestamp = 0;
  let lastAcceptedAccuracy = Number.POSITIVE_INFINITY;
  const maxCacheAgeMs = options.maxCacheAgeMs ?? 15000;
  const timeoutMs = options.timeoutMs ?? 15000;

  const handlePosition = (pos: GeolocationPosition) => {
    if (stopped) return;
    const { latitude, longitude, accuracy } = pos.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    const ts = Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now();
    // Ignore stale fixes older than an already accepted newer reading
    if (ts < lastAcceptedTimestamp) return;
    // Reject any cached fix older than maxCacheAgeMs (including the very first sample!)
    if (Date.now() - ts > maxCacheAgeMs) {
      return;
    }
    // If same timestamp, only update if accuracy improved
    const acc = typeof accuracy === 'number' && Number.isFinite(accuracy) ? Math.round(accuracy) : null;
    if (ts === lastAcceptedTimestamp && acc !== null && acc >= lastAcceptedAccuracy) return;

    lastAcceptedTimestamp = ts;
    if (acc !== null) lastAcceptedAccuracy = acc;

    options.onFix({
      latitude,
      longitude,
      accuracyMeters: acc,
      timestamp: ts,
    });
  };

  const handleError = (err: GeolocationPositionError) => {
    if (stopped) return;
    if (err.code === err.PERMISSION_DENIED) {
      options.onError?.('Location permission was denied. Enable GPS/location access and retry.', err.code);
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      options.onError?.('GPS signal is unavailable right now. Move near a window/open sky or drag the pin manually.', err.code);
    } else if (err.code === err.TIMEOUT) {
      options.onError?.('Location request timed out before acquiring a fresh GPS fix. You can retry or drag the pin.', err.code);
    } else {
      options.onError?.(err.message || 'Unable to read GPS location.', err.code);
    }
  };

  const geoOpts: PositionOptions = {
    enableHighAccuracy: options.enableHighAccuracy ?? true,
    timeout: timeoutMs,
    maximumAge: 0,
  };

  navigator.geolocation.getCurrentPosition(handlePosition, handleError, geoOpts);
  const watchId = navigator.geolocation.watchPosition(handlePosition, handleError, geoOpts);

  return () => {
    stopped = true;
    try {
      navigator.geolocation.clearWatch(watchId);
    } catch {
      // ignore cleanup failures
    }
  };
}

export function getBrowserGoogleMapsKey(): string {
  const raw = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || '').trim();
  const lower = raw.toLowerCase();
  if (
    !raw ||
    lower.startsWith('your_') ||
    lower.includes('your_website_api_key') ||
    lower.includes('replace_with') ||
    lower === 'changeme'
  ) {
    return '';
  }
  return raw;
}

export function loadGoogleMapsBrowserApi(): Promise<GoogleMapsApiNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Maps requires a browser environment.'));
  }
  if (window.__atlasMapsAuthFailed) {
    return Promise.reject(new Error('Google Maps authentication failed. Check referrer and API restrictions.'));
  }
  if (window.google?.maps?.Map) {
    return Promise.resolve(window.google);
  }
  if (window.__atlasMapsLoadPromise) {
    return window.__atlasMapsLoadPromise;
  }

  const apiKey = getBrowserGoogleMapsKey();
  if (!apiKey) {
    return Promise.reject(new Error('NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not configured.'));
  }

  window.__atlasMapsLoadPromise = new Promise((resolve, reject) => {
    window.gm_authFailure = () => {
      window.__atlasMapsAuthFailed = true;
      window.__atlasMapsLoadPromise = undefined;
      reject(new Error('Google Maps authentication failed. Verify HTTP referrer & API restrictions.'));
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[data-atlas-google-maps="true"], script[src*="maps.googleapis.com/maps/api/js"]'
    );
    if (existing) {
      let attempts = 0;
      const poll = setInterval(() => {
        attempts++;
        if (window.__atlasMapsAuthFailed) {
          clearInterval(poll);
          reject(new Error('Google Maps authentication failed.'));
        } else if (window.google?.maps?.Map) {
          clearInterval(poll);
          resolve(window.google);
        } else if (attempts > 50) {
          clearInterval(poll);
          window.__atlasMapsLoadPromise = undefined;
          reject(new Error('Google Maps script timed out while loading.'));
        }
      }, 150);
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
      apiKey
    )}&libraries=places,geometry&v=weekly`;
    script.async = true;
    script.defer = true;
    script.dataset.atlasGoogleMaps = 'true';
    script.onload = () => {
      if (window.google?.maps?.Map && !window.__atlasMapsAuthFailed) {
        resolve(window.google);
      } else {
        window.__atlasMapsLoadPromise = undefined;
        reject(new Error('Google Maps namespace missing after script load.'));
      }
    };
    script.onerror = () => {
      window.__atlasMapsLoadPromise = undefined;
      reject(new Error('Failed to load Google Maps JavaScript API script.'));
    };
    document.head.appendChild(script);
  });

  return window.__atlasMapsLoadPromise;
}

export function parseBrowserPlaceComponents(
  components: GoogleAddressComponent[],
  displayName?: string,
  types: string[] = []
): Omit<BrowserPlaceDetails, 'placeId' | 'latitude' | 'longitude' | 'formattedAddress'> {
  let streetNumber = '';
  let subpremise = '';
  let premise = '';
  let route = '';
  let sublocality3 = '';
  let sublocality2 = '';
  let sublocality1 = '';
  let neighborhood = '';
  let locality = '';
  let admin2 = '';
  let admin1 = '';
  let postalCode = '';
  let country = '';
  let landmark = '';

  for (const comp of components || []) {
    const val = String(comp?.longText ?? comp?.long_name ?? '').trim();
    const compTypes: string[] = Array.isArray(comp?.types) ? comp.types : [];
    if (!val) continue;

    if (compTypes.includes('street_number') && !streetNumber) streetNumber = val;
    if (compTypes.includes('subpremise') && !subpremise) subpremise = val;
    if ((compTypes.includes('premise') || compTypes.includes('apartment_building')) && !premise) premise = val;
    if (compTypes.includes('route') && !route) route = val;
    if (compTypes.includes('neighborhood') && !neighborhood) neighborhood = val;
    if (compTypes.includes('sublocality_level_3') && !sublocality3) sublocality3 = val;
    if (compTypes.includes('sublocality_level_2') && !sublocality2) sublocality2 = val;
    if (compTypes.includes('sublocality_level_1') && !sublocality1) sublocality1 = val;
    if (compTypes.includes('sublocality') && !sublocality1 && !sublocality2) sublocality1 = val;
    if (compTypes.includes('locality') && !locality) locality = val;
    if (compTypes.includes('administrative_area_level_2') && !admin2) admin2 = val;
    if (compTypes.includes('administrative_area_level_1') && !admin1) admin1 = val;
    if (compTypes.includes('postal_code') && !postalCode) postalCode = val;
    if (compTypes.includes('country') && !country) country = val;
    if ((compTypes.includes('point_of_interest') || compTypes.includes('establishment')) && !landmark) landmark = val;
  }

  const doorNo = subpremise && streetNumber && subpremise !== streetNumber
    ? `${subpremise}, ${streetNumber}`
    : (subpremise || streetNumber || undefined);
  const buildingName = premise || (types.includes('premise') || types.includes('apartment_complex') ? displayName : undefined) || undefined;
  if (!landmark && displayName && displayName !== route && displayName !== buildingName && displayName !== sublocality1) {
    landmark = displayName;
  }

  const area = neighborhood || sublocality2 || sublocality1 || undefined;
  const sublocality =
    [sublocality1, sublocality2].find((candidate) => candidate && candidate !== area) ||
    sublocality1 ||
    sublocality2 ||
    undefined;
  const cross =
    sublocality3 && sublocality3 !== area && /\b(cross|main|stage|block|phase)\b/i.test(sublocality3)
      ? sublocality3
      : sublocality2 && sublocality2 !== area && /\b(cross|main|stage|block|phase)\b/i.test(sublocality2)
        ? sublocality2
        : undefined;

  const line1Parts = [doorNo, buildingName, route].filter(Boolean);
  const line2Parts = [cross, area, sublocality !== area ? sublocality : undefined].filter(Boolean);

  return {
    displayName,
    doorNo,
    buildingName,
    street: route || undefined,
    cross,
    area,
    sublocality,
    landmark: landmark || undefined,
    addressLine1: line1Parts.join(', ') || undefined,
    addressLine2: line2Parts.join(', ') || undefined,
    city: locality || undefined,
    district: admin2 || undefined,
    state: admin1 || undefined,
    postalCode: postalCode || undefined,
    country: country || undefined,
  };
}

let browserSessionTokenInstance: unknown = null;

export function resetBrowserPlaceSessionToken() {
  browserSessionTokenInstance = null;
}

export async function searchPlacesBrowserNew(
  query: string,
  options?: { cityHint?: string; lat?: number; lng?: number }
): Promise<BrowserPlaceSuggestion[] | null> {
  if (!getBrowserGoogleMapsKey() || query.trim().length < 2) return null;
  try {
    const g = await loadGoogleMapsBrowserApi();
    const placesLib = g.maps.places || (await g.maps.importLibrary?.('places'));
    if (!placesLib?.AutocompleteSuggestion?.fetchAutocompleteSuggestions) {
      return null;
    }

    if (!browserSessionTokenInstance && placesLib.AutocompleteSessionToken) {
      browserSessionTokenInstance = new placesLib.AutocompleteSessionToken();
    }

    const inputText =
      options?.cityHint && !query.toLowerCase().includes(options.cityHint.toLowerCase())
        ? `${query.trim()}, ${options.cityHint}`
        : query.trim();

    const request: Record<string, unknown> = {
      input: inputText,
      includedRegionCodes: ['in'],
      language: 'en',
    };
    if (browserSessionTokenInstance) {
      request.sessionToken = browserSessionTokenInstance;
    }
    if (typeof options?.lat === 'number' && typeof options?.lng === 'number' && Number.isFinite(options.lat) && Number.isFinite(options.lng)) {
      request.locationBias = {
        center: { lat: options.lat, lng: options.lng },
        radius: 25000,
      };
    }

    const { suggestions } = await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
    if (!Array.isArray(suggestions)) return [];

    return suggestions
      .filter((s): s is { placePrediction: GooglePlacePrediction } => Boolean(s?.placePrediction?.placeId))
      .slice(0, 8)
      .map((s) => {
        const p = s.placePrediction;
        const mainText = p.mainText?.text || p.text?.text || '';
        const secondaryText = p.secondaryText?.text || '';
        const formattedAddress = p.text?.text || [mainText, secondaryText].filter(Boolean).join(', ');
        return {
          placeId: String(p.placeId),
          mainText,
          secondaryText,
          formattedAddress,
          isGooglePlace: true as const,
          types: Array.isArray(p.types) ? p.types : [],
          rawPrediction: p,
        };
      });
  } catch {
    return null;
  }
}

export async function fetchPlaceDetailsBrowserNew(
  suggestion: BrowserPlaceSuggestion
): Promise<BrowserPlaceDetails | null> {
  try {
    const g = await loadGoogleMapsBrowserApi();
    const placesLib = g.maps.places || (await g.maps.importLibrary?.('places'));
    const place =
      suggestion.rawPrediction?.toPlace?.() ||
      (placesLib?.Place ? new placesLib.Place({ id: suggestion.placeId }) : null);
    if (!place?.fetchFields) return null;

    await place.fetchFields({
      fields: ['id', 'displayName', 'formattedAddress', 'location', 'addressComponents', 'types'],
    });
    resetBrowserPlaceSessionToken();

    const loc = place.location;
    const lat = typeof loc?.lat === 'function' ? loc.lat() : loc?.lat;
    const lng = typeof loc?.lng === 'function' ? loc.lng() : loc?.lng;
    if (typeof lat !== 'number' || typeof lng !== 'number') return null;

    const parsed = parseBrowserPlaceComponents(
      place.addressComponents || [],
      typeof place.displayName === 'string' ? place.displayName : place.displayName?.text,
      place.types || suggestion.types
    );

    return {
      placeId: String(place.id || suggestion.placeId),
      latitude: lat,
      longitude: lng,
      formattedAddress: String(place.formattedAddress || suggestion.formattedAddress || ''),
      ...parsed,
    };
  } catch {
    return null;
  }
}

export type GeolocationErrorCode =
  | 'PERMISSION_DENIED'
  | 'POSITION_UNAVAILABLE'
  | 'TIMEOUT'
  | 'STALE'
  | 'UNSUPPORTED';

export type LocationConfidenceLevel = 'HIGH' | 'GOOD' | 'APPROXIMATE' | 'LOW' | 'MANUAL';

export interface GeolocationAcquisitionResult {
  ok: true;
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  confidence: LocationConfidenceLevel;
  timestamp: number;
  sampleCount: number;
  maxSpreadMeters: number;
}

export interface GeolocationAcquisitionFailure {
  ok: false;
  code: GeolocationErrorCode;
  message: string;
}

function haversineMetersBrowser(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function classifyGpsConfidence(accuracyMeters: number | null | undefined): LocationConfidenceLevel {
  if (typeof accuracyMeters !== 'number' || !Number.isFinite(accuracyMeters)) return 'APPROXIMATE';
  if (accuracyMeters <= 20) return 'HIGH';
  if (accuracyMeters <= 50) return 'GOOD';
  if (accuracyMeters <= 250) return 'APPROXIMATE';
  return 'LOW';
}

/**
 * Acquires device GPS with high-accuracy settings, rejecting stale fixes (>60s)
 * and sampling briefly with watchPosition when the first reading has coarse accuracy (>25m).
 * Never averages coordinates blindly; returns exact coordinates of the best recent fix.
 */
export async function acquireBestGeolocationFix(options?: {
  timeoutMs?: number;
  settleWindowMs?: number;
  targetAccuracyMeters?: number;
}): Promise<GeolocationAcquisitionResult | GeolocationAcquisitionFailure> {
  if (typeof window === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      code: 'UNSUPPORTED',
      message: 'Browser geolocation is not supported on this device.',
    };
  }

  const timeoutMs = options?.timeoutMs ?? 12000;
  const settleWindowMs = options?.settleWindowMs ?? 3500;
  const targetAccuracyMeters = options?.targetAccuracyMeters ?? 25;

  return new Promise((resolve) => {
    const samples: Array<{ lat: number; lng: number; acc: number | null; ts: number }> = [];
    let resolved = false;
    let watchId: number | null = null;
    let overallTimer: ReturnType<typeof setTimeout> | null = null;
    let settleTimer: ReturnType<typeof setTimeout> | null = null;

    const cleanup = () => {
      if (watchId !== null && typeof navigator.geolocation.clearWatch === 'function') {
        try {
          navigator.geolocation.clearWatch(watchId);
        } catch {}
        watchId = null;
      }
      if (overallTimer) clearTimeout(overallTimer);
      if (settleTimer) clearTimeout(settleTimer);
    };

    const finishWithBestSample = () => {
      if (resolved) return;
      if (samples.length === 0) {
        resolved = true;
        cleanup();
        resolve({
          ok: false,
          code: 'TIMEOUT',
          message: 'Location detection timed out before a valid GPS fix could be obtained.',
        });
        return;
      }

      // Rank samples: prefer most accurate, breaking ties by newest timestamp
      const ranked = [...samples].sort((a, b) => {
        const accA = a.acc ?? Number.MAX_SAFE_INTEGER;
        const accB = b.acc ?? Number.MAX_SAFE_INTEGER;
        if (Math.abs(accA - accB) > 5) return accA - accB;
        return b.ts - a.ts;
      });
      const best = ranked[0];

      let maxSpreadMeters = 0;
      for (const s of samples) {
        const d = haversineMetersBrowser(best.lat, best.lng, s.lat, s.lng);
        if (d > maxSpreadMeters) maxSpreadMeters = Math.round(d);
      }

      resolved = true;
      cleanup();
      resolve({
        ok: true,
        latitude: best.lat,
        longitude: best.lng,
        accuracyMeters: best.acc !== null ? Math.round(best.acc) : null,
        confidence: classifyGpsConfidence(best.acc),
        timestamp: best.ts,
        sampleCount: samples.length,
        maxSpreadMeters,
      });
    };

    const handlePosition = (pos: GeolocationPosition) => {
      if (resolved) return;
      const now = Date.now();
      const fixTs = pos.timestamp || now;
      // Reject stale cached coordinates (> 60s old)
      if (now - fixTs > 60_000) {
        if (samples.length === 0 && !settleTimer) {
          // Wait briefly for a live fix rather than accepting an outdated cache
          return;
        }
        return;
      }

      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)) {
        return;
      }

      const acc =
        typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
          ? pos.coords.accuracy
          : null;
      samples.push({ lat, lng, acc, ts: fixTs });

      // Good fix already acquired -> finish right away
      if (acc !== null && acc <= targetAccuracyMeters) {
        finishWithBestSample();
        return;
      }

      // First coarse reading arrived -> allow short settle window for GPS/Wi-Fi refinement
      if (!settleTimer && typeof navigator.geolocation.watchPosition === 'function') {
        settleTimer = setTimeout(finishWithBestSample, settleWindowMs);
      } else if (samples.length >= 3) {
        const recent = samples.slice(-2);
        const bestSoFar = samples.reduce((min, s) => (s.acc !== null && s.acc < min ? s.acc : min), Infinity);
        const drift = haversineMetersBrowser(recent[0].lat, recent[0].lng, recent[1].lat, recent[1].lng);
        // Only stop early if we have at least an acceptable (<=50m) reading; keep refining ~100m fixes until settleWindowMs
        if (bestSoFar <= 50 && drift <= 30) {
          finishWithBestSample();
        }
      }
    };

    const handleError = (error: GeolocationPositionError) => {
      if (resolved) return;
      if (samples.length > 0) {
        finishWithBestSample();
        return;
      }
      resolved = true;
      cleanup();
      if (error.code === 1) {
        resolve({
          ok: false,
          code: 'PERMISSION_DENIED',
          message: 'Location permission was denied. Allow GPS access in browser settings or search your area manually.',
        });
      } else if (error.code === 2) {
        resolve({
          ok: false,
          code: 'POSITION_UNAVAILABLE',
          message: 'Device GPS signal is currently unavailable. Try moving outdoors or search your address manually.',
        });
      } else {
        resolve({
          ok: false,
          code: 'TIMEOUT',
          message: 'GPS request timed out. Please retry or select your location on the map.',
        });
      }
    };

    overallTimer = setTimeout(() => {
      if (!resolved) {
        if (samples.length > 0) {
          finishWithBestSample();
        } else {
          resolved = true;
          cleanup();
          resolve({
            ok: false,
            code: 'TIMEOUT',
            message: 'GPS detection timed out. Please retry or choose your address manually.',
          });
        }
      }
    }, timeoutMs);

    if (typeof navigator.geolocation.watchPosition === 'function') {
      watchId = navigator.geolocation.watchPosition(handlePosition, handleError, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: timeoutMs,
      });
    } else {
      navigator.geolocation.getCurrentPosition(handlePosition, handleError, {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: timeoutMs,
      });
    }
  });
}
