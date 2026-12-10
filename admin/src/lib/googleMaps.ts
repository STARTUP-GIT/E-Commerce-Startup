/**
 * Centralized Browser Google Maps JavaScript API Layer for Admin Dashboard
 * Uses ONLY NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (browser key).
 * Reverse geocoding, Routes, and Roads APIs ALWAYS run through the backend server key.
 */

export interface GoogleMapsApiNamespace {
  maps: {
    Map: new (el: HTMLElement, opts: Record<string, unknown>) => GoogleMapInstance;
    Marker: new (opts: Record<string, unknown>) => GoogleMarkerInstance;
    Polyline: new (opts: Record<string, unknown>) => GooglePolylineInstance;
    Polygon?: new (opts: Record<string, unknown>) => any;
    Circle?: new (opts: Record<string, unknown>) => any;
    LatLngBounds: new () => GoogleLatLngBounds;
    SymbolPath: { CIRCLE: unknown; FORWARD_CLOSED_ARROW?: unknown; BACKWARD_CLOSED_ARROW?: unknown };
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
