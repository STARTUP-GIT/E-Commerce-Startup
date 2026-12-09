/**
 * Centralized Browser Google Maps JavaScript API & Places API (New) Layer for Delivery App
 * Uses ONLY NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (browser key).
 * Reverse geocoding, Routes, and Roads APIs ALWAYS run through the backend server key.
 */

export interface GoogleMapsApiNamespace {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
    Polyline: new (opts: Record<string, unknown>) => GooglePolylineInstance;
    LatLngBounds: new () => GoogleLatLngBounds;
    SymbolPath: { CIRCLE: unknown; FORWARD_CLOSED_ARROW?: unknown };
    Animation: { DROP: unknown; BOUNCE: unknown };
    ControlPosition: Record<string, unknown>;
    Point: new (x: number, y: number) => unknown;
    Size: new (w: number, h: number) => unknown;
    event: { trigger: (target: unknown, evt: string) => void; clearInstanceListeners?: (target: unknown) => void };
    importLibrary?: (lib: string) => Promise<unknown>;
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
  setOptions?: (opts: Record<string, unknown>) => void;
  addListener: (eventName: string, handler: () => void) => void;
}

export type GooglePolylineInstance = GoogleOverlayInstance;

export interface GoogleLatLngBounds {
  extend: (pt: { lat: number; lng: number }) => void;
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

export interface GeolocationFix {
  latitude: number;
  longitude: number;
  accuracyMeters: number | null;
  heading: number | null;
  speedKmh: number | null;
  timestamp: number;
}

export interface AccurateGeolocationWatchOptions {
  onFix: (fix: GeolocationFix) => void;
  onError?: (message: string, code?: number) => void;
  enableHighAccuracy?: boolean;
  timeoutMs?: number;
  maxCacheAgeMs?: number;
}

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
    const { latitude, longitude, accuracy, heading, speed } = pos.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;

    const ts = Number.isFinite(pos.timestamp) ? pos.timestamp : Date.now();
    if (ts < lastAcceptedTimestamp) return;
    if (lastAcceptedTimestamp > 0 && Date.now() - ts > maxCacheAgeMs && ts <= lastAcceptedTimestamp) {
      return;
    }
    const acc = typeof accuracy === 'number' && Number.isFinite(accuracy) ? Math.round(accuracy) : null;
    if (ts === lastAcceptedTimestamp && acc !== null && acc >= lastAcceptedAccuracy) return;

    lastAcceptedTimestamp = ts;
    if (acc !== null) lastAcceptedAccuracy = acc;

    options.onFix({
      latitude: Number(latitude.toFixed(6)),
      longitude: Number(longitude.toFixed(6)),
      accuracyMeters: acc,
      heading: typeof heading === 'number' && Number.isFinite(heading) ? heading : null,
      speedKmh: typeof speed === 'number' && Number.isFinite(speed) ? Number((speed * 3.6).toFixed(1)) : null,
      timestamp: ts,
    });
  };

  const handleError = (err: GeolocationPositionError) => {
    if (stopped) return;
    if (err.code === err.PERMISSION_DENIED) {
      options.onError?.('Location permission was denied. Enable GPS/location access and retry.', err.code);
    } else if (err.code === err.POSITION_UNAVAILABLE) {
      options.onError?.('GPS signal is unavailable right now.', err.code);
    } else if (err.code === err.TIMEOUT) {
      options.onError?.('GPS fix timed out. Please retry.', err.code);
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
      // ignore cleanup failure
    }
  };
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

function haversineMetersDelivery(lat1: number, lng1: number, lat2: number, lng2: number): number {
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
  if (accuracyMeters <= 10) return 'HIGH';
  if (accuracyMeters <= 30) return 'GOOD';
  if (accuracyMeters <= 150) return 'APPROXIMATE';
  return 'LOW';
}

export async function acquireBestGeolocationFix(options?: {
  timeoutMs?: number;
  settleWindowMs?: number;
  targetAccuracyMeters?: number;
}): Promise<GeolocationAcquisitionResult | GeolocationAcquisitionFailure> {
  if (typeof window === 'undefined' || !('geolocation' in navigator)) {
    return { ok: false, code: 'UNSUPPORTED', message: 'Browser geolocation is not supported on this device.' };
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
        try { navigator.geolocation.clearWatch(watchId); } catch {}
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
        resolve({ ok: false, code: 'TIMEOUT', message: 'Location detection timed out.' });
        return;
      }
      const ranked = [...samples].sort((a, b) => {
        const accA = a.acc ?? Number.MAX_SAFE_INTEGER;
        const accB = b.acc ?? Number.MAX_SAFE_INTEGER;
        if (Math.abs(accA - accB) > 5) return accA - accB;
        return b.ts - a.ts;
      });
      const best = ranked[0];
      let maxSpreadMeters = 0;
      for (const s of samples) {
        const d = haversineMetersDelivery(best.lat, best.lng, s.lat, s.lng);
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
      if (now - fixTs > 60_000) return;
      const lat = pos.coords.latitude;
      const lng = pos.coords.longitude;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (Math.abs(lat) < 0.0001 && Math.abs(lng) < 0.0001)) return;
      const acc = typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null;
      samples.push({ lat, lng, acc, ts: fixTs });
      if (acc !== null && acc <= targetAccuracyMeters) {
        finishWithBestSample();
        return;
      }
      if (!settleTimer && typeof navigator.geolocation.watchPosition === 'function') {
        settleTimer = setTimeout(finishWithBestSample, settleWindowMs);
      } else if (samples.length >= 3) {
        const recent = samples.slice(-2);
        if (haversineMetersDelivery(recent[0].lat, recent[0].lng, recent[1].lat, recent[1].lng) <= 30) {
          finishWithBestSample();
        }
      }
    };

    const handleError = (error: GeolocationPositionError) => {
      if (resolved) return;
      if (samples.length > 0) { finishWithBestSample(); return; }
      resolved = true;
      cleanup();
      if (error.code === 1) {
        resolve({ ok: false, code: 'PERMISSION_DENIED', message: 'Location permission denied. Enable GPS access or select your hub manually.' });
      } else if (error.code === 2) {
        resolve({ ok: false, code: 'POSITION_UNAVAILABLE', message: 'GPS signal unavailable. Move outdoors or pick your service area.' });
      } else {
        resolve({ ok: false, code: 'TIMEOUT', message: 'GPS timed out. Please retry or select your service area.' });
      }
    };

    overallTimer = setTimeout(() => {
      if (!resolved) {
        if (samples.length > 0) finishWithBestSample();
        else {
          resolved = true;
          cleanup();
          resolve({ ok: false, code: 'TIMEOUT', message: 'GPS detection timed out.' });
        }
      }
    }, timeoutMs);

    if (typeof navigator.geolocation.watchPosition === 'function') {
      watchId = navigator.geolocation.watchPosition(handlePosition, handleError, { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs });
    } else {
      navigator.geolocation.getCurrentPosition(handlePosition, handleError, { enableHighAccuracy: true, maximumAge: 0, timeout: timeoutMs });
    }
  });
}
