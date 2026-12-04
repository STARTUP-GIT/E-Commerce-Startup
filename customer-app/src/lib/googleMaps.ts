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
    else if (compTypes.includes('subpremise') && !subpremise) subpremise = val;
    else if ((compTypes.includes('premise') || compTypes.includes('apartment_building')) && !premise) premise = val;
    else if (compTypes.includes('route') && !route) route = val;
    else if (compTypes.includes('neighborhood') && !neighborhood) neighborhood = val;
    else if (compTypes.includes('sublocality_level_3') && !sublocality3) sublocality3 = val;
    else if (compTypes.includes('sublocality_level_2') && !sublocality2) sublocality2 = val;
    else if (compTypes.includes('sublocality_level_1') && !sublocality1) sublocality1 = val;
    else if (compTypes.includes('locality') && !locality) locality = val;
    else if (compTypes.includes('administrative_area_level_2') && !admin2) admin2 = val;
    else if (compTypes.includes('administrative_area_level_1') && !admin1) admin1 = val;
    else if (compTypes.includes('postal_code') && !postalCode) postalCode = val;
    else if (compTypes.includes('country') && !country) country = val;
    else if ((compTypes.includes('point_of_interest') || compTypes.includes('establishment')) && !landmark) landmark = val;
  }

  const doorNo = subpremise && streetNumber && subpremise !== streetNumber
    ? `${subpremise}, ${streetNumber}`
    : (subpremise || streetNumber || undefined);
  const buildingName = premise || (types.includes('premise') || types.includes('apartment_complex') ? displayName : undefined) || undefined;
  if (!landmark && displayName && displayName !== route && displayName !== buildingName && displayName !== sublocality1) {
    landmark = displayName;
  }

  const area = neighborhood || sublocality2 || sublocality1 || undefined;
  const cross =
    sublocality3 && sublocality3 !== area && /\b(cross|main|stage|block|phase)\b/i.test(sublocality3)
      ? sublocality3
      : sublocality2 && sublocality2 !== area && /\b(cross|main|stage|block|phase)\b/i.test(sublocality2)
        ? sublocality2
        : undefined;

  const line1Parts = [doorNo, buildingName, route].filter(Boolean);
  const line2Parts = [cross, area].filter(Boolean);

  return {
    displayName,
    doorNo,
    buildingName,
    street: route || undefined,
    cross,
    area,
    landmark: landmark || undefined,
    addressLine1: line1Parts.join(', ') || undefined,
    addressLine2: line2Parts.join(', ') || undefined,
    city: locality || admin2 || undefined,
    district: admin2 || locality || undefined,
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
      latitude: Number(lat.toFixed(6)),
      longitude: Number(lng.toFixed(6)),
      formattedAddress: String(place.formattedAddress || suggestion.formattedAddress || ''),
      ...parsed,
    };
  } catch {
    return null;
  }
}
