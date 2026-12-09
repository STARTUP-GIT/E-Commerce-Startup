import axios from "axios";
import { logger } from "../../../config/logger.js";

export interface LatLng {
  lat: number;
  lng: number;
}

export type GoogleTravelMode = "TWO_WHEELER" | "DRIVE" | "BICYCLE";

export interface RouteStep {
  instruction: string;
  maneuver?: string;
  roadName?: string;
  distanceMeters: number;
  durationSeconds: number;
  distanceText?: string;
  durationText?: string;
}

export interface AlternativeRouteSummary {
  routeIndex: number;
  description?: string;
  distanceKm: number;
  durationMins: number;
  polyline?: string;
  routeLabels?: string[];
}

export interface RouteResult {
  distanceKm: number;
  roadDistanceKm: number | null;
  straightLineDistanceKm: number;
  durationMins: number;
  staticDurationMins?: number;
  polyline?: string;
  steps?: RouteStep[];
  alternativeRoutes?: AlternativeRouteSummary[];
  routeDescription?: string;
  routeLabels?: string[];
  isEstimatedFallback?: boolean;
  travelModeUsed: GoogleTravelMode | "FALLBACK";
  source: "GOOGLE_MAPS" | "FALLBACK_CALCULATION";
  providerApi: "ROUTES_API" | "FALLBACK";
  routeStatus: "OK" | "REGIONAL_FALLBACK" | "UNAVAILABLE" | "QUOTA_EXCEEDED" | "INVALID_KEY" | "ERROR";
  warningMessage?: string;
  navigationUrl: string;
  pickupNavigationUrl: string;
  dropoffNavigationUrl: string;
}

export interface NearestRoadResult {
  snappedPoint?: LatLng;
  placeId?: string;
  roadName?: string;
  distanceMeters?: number;
  status: "OK" | "ZERO_RESULTS" | "QUOTA_EXCEEDED" | "INVALID_KEY" | "DISABLED" | "ERROR";
  error?: string;
}

export interface RouteMatrixEntry {
  originIndex: number;
  destinationIndex: number;
  distanceMeters: number;
  durationSeconds: number;
  condition: string;
  travelModeUsed: GoogleTravelMode | "FALLBACK";
}

export interface ParsedGoogleAddress {
  doorNo?: string;
  buildingName?: string;
  street?: string;
  cross?: string;
  area?: string;
  sublocality?: string;
  locality?: string;
  landmark?: string;
  sublocality1?: string;
  sublocality2?: string;
  sublocality3?: string;
  neighborhood?: string;
  city: string;
  district: string;
  state: string;
  postalCode?: string;
  country: string;
  addressLine1?: string;
  addressLine2?: string;
  candidateAreas: string[];
  hasMissingDoorNo: boolean;
}

export interface PlaceAutocompletePrediction {
  placeId: string;
  placeResourceName?: string;
  formattedAddress: string;
  mainText: string;
  secondaryText: string;
  types: string[];
  isGooglePlace: true;
}

export interface PlaceDetailsResult extends ParsedGoogleAddress {
  placeId: string;
  displayName?: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  types: string[];
}

export const haversineStraightLineKm = (a: LatLng, b: LatLng): number => {
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = Number(a.lat);
  const lon1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lon2 = Number(b.lng);

  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const earthRadiusKm = 6371;

  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * sinLon * sinLon;
  const straightLine = 2 * earthRadiusKm * Math.asin(Math.sqrt(h));

  return Math.round(straightLine * 100) / 100;
};

export const haversineDistanceMeters = (a: LatLng, b: LatLng): number => {
  const R = 6371000;
  const toRadians = (deg: number) => (deg * Math.PI) / 180;
  const lat1 = Number(a.lat);
  const lon1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lon2 = Number(b.lng);
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lon2 - lon1);
  const h =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(2 * R * Math.asin(Math.sqrt(h)));
};

export const haversineDistanceKm = (a: LatLng, b: LatLng): number => {
  const straightLine = haversineStraightLineKm(a, b);
  // Fallback urban road winding factor when Routes API is unavailable
  return Math.round(straightLine * 1.35 * 100) / 100;
};

function parseDurationSeconds(durationStr?: string): number {
  if (!durationStr) return 0;
  const match = String(durationStr).match(/^(\d+(?:\.\d+)?)s$/);
  if (match) {
    return Math.round(Number(match[1]));
  }
  const num = Number(durationStr);
  return Number.isFinite(num) ? Math.round(num) : 0;
}

export function mapVehicleTypeToTravelMode(vehicleType?: string | null): GoogleTravelMode {
  const v = String(vehicleType || "").trim().toUpperCase();
  if (v === "BICYCLE" || v === "CYCLE") return "BICYCLE";
  if (v === "CAR" || v === "VAN" || v === "TRUCK" || v === "AUTO" || v === "DRIVE") return "DRIVE";
  // Default fleet vehicle (MOTORCYCLE, SCOOTER, EV, TWO_WHEELER)
  return "TWO_WHEELER";
}

/**
 * Shared parser for Google Geocoding API `address_components` (long_name/short_name)
 * and Places API (New) `addressComponents` (longText/shortText).
 * Preserves every distinct hierarchical level without overwriting or fabricating missing fields.
 */
export function parseGoogleAddressComponents(
  rawComponents: any[] = [],
  options?: { displayName?: string; types?: string[] }
): ParsedGoogleAddress {
  let streetNumber = "";
  let subpremise = "";
  let premise = "";
  let route = "";
  let intersection = "";
  let sublocality3 = "";
  let sublocality2 = "";
  let neighborhood = "";
  let sublocality1 = "";
  let locality = "";
  let adminArea3 = "";
  let adminArea2 = "";
  let adminArea1 = "";
  let postalCode = "";
  let country = "";
  let pointOfInterest = "";

  for (const comp of rawComponents || []) {
    const types: string[] = Array.isArray(comp.types) ? comp.types : [];
    const name: string = (comp.longText ?? comp.long_name ?? "").trim();
    if (!name) continue;

    if (types.includes("street_number") && !streetNumber) streetNumber = name;
    if (types.includes("subpremise") && !subpremise) subpremise = name;
    if ((types.includes("premise") || types.includes("apartment_building") || types.includes("apartment_complex")) && !premise) {
      premise = name;
    }
    if (types.includes("route") && !route) route = name;
    if (types.includes("intersection") && !intersection) intersection = name;
    if (types.includes("sublocality_level_3") && !sublocality3) sublocality3 = name;
    if (types.includes("neighborhood") && !neighborhood) neighborhood = name;
    if (types.includes("sublocality_level_2") && !sublocality2) sublocality2 = name;
    if ((types.includes("sublocality_level_1") || (types.includes("sublocality") && !types.includes("sublocality_level_2") && !types.includes("sublocality_level_3"))) && !sublocality1) {
      sublocality1 = name;
    }
    if (types.includes("locality") && !locality) locality = name;
    if (types.includes("administrative_area_level_3") && !adminArea3) adminArea3 = name;
    if (types.includes("administrative_area_level_2") && !adminArea2) adminArea2 = name;
    if (types.includes("administrative_area_level_1") && !adminArea1) adminArea1 = name;
    if (types.includes("postal_code") && !postalCode) postalCode = name;
    if (types.includes("country") && !country) country = name;
    if ((types.includes("point_of_interest") || types.includes("establishment") || types.includes("landmark")) && !pointOfInterest) {
      pointOfInterest = name;
    }
  }

  // If Place Details returned a displayName for a building/POI/establishment, surface it only as landmark or buildingName when appropriate
  const displayName = options?.displayName?.trim() || "";
  const placeTypes = options?.types || [];
  if (displayName) {
    const isPoiOrEstablishment = placeTypes.some((t) =>
      ["point_of_interest", "establishment", "store", "shopping_mall", "hospital", "school", "university", "landmark", "premise", "subpremise", "apartment_building", "apartment_complex"].includes(t)
    );
    if (isPoiOrEstablishment) {
      if ((placeTypes.includes("premise") || placeTypes.includes("apartment_building") || placeTypes.includes("apartment_complex")) && !premise) {
        premise = displayName;
      } else if (!pointOfInterest && displayName !== route && displayName !== locality && displayName !== sublocality1 && displayName !== sublocality2 && displayName !== neighborhood) {
        pointOfInterest = displayName;
      }
    }
  }

  const doorNo = subpremise && streetNumber && subpremise !== streetNumber
    ? `${subpremise}, ${streetNumber}`
    : (subpremise || streetNumber || "");

  const buildingName = premise || "";
  // Street strictly comes from route (never copy locality or area into street)
  const street = route || "";

  const isCrossOrMainName = (val: string) => {
    const lower = val.toLowerCase();
    return /\b(cross|main|stage|block|phase|sector)\b/i.test(lower);
  };

  // City strictly from locality; District strictly from administrative_area_level_2 / level_3 (never copy city into district)
  // Note: In India, Google often returns revenue divisions (e.g. "Mysore Division") in administrative_area_level_2.
  // When administrative_area_level_2 is a Division and administrative_area_level_3 has a more specific district/taluk, prefer adminArea3 unless it's strictly a taluk-only sub-unit.
  const city = locality || "";
  const isDivision2 = /\bdivision\b/i.test(adminArea2);
  const district = isDivision2 && adminArea3 && !/\btaluk\b/i.test(adminArea3)
    ? adminArea3
    : adminArea2 || adminArea3 || "";

  const candidateAreas: string[] = [];
  for (const cand of [neighborhood, sublocality2, sublocality1, sublocality3]) {
    if (cand && cand !== city && cand !== district && !candidateAreas.includes(cand)) {
      candidateAreas.push(cand);
    }
  }

  // Area / Neighbourhood: prefer specific neighbourhood or sublocality_level_2 over broad sublocality_level_1
  const area =
    (neighborhood && neighborhood !== city && neighborhood !== district ? neighborhood : "") ||
    (sublocality2 && sublocality2 !== city && sublocality2 !== district ? sublocality2 : "") ||
    (sublocality1 && sublocality1 !== city && sublocality1 !== district ? sublocality1 : "") ||
    candidateAreas[0] ||
    "";

  // Sub-locality: strictly from sublocality levels (never invent from city or copy area blindly)
  const sublocality =
    (sublocality2 && sublocality2 !== area && sublocality2 !== city ? sublocality2 : "") ||
    (sublocality1 && sublocality1 !== area && sublocality1 !== city ? sublocality1 : "") ||
    (sublocality3 && sublocality3 !== area && sublocality3 !== city ? sublocality3 : "") ||
    (sublocality1 && sublocality1 !== city ? sublocality1 : "") ||
    (sublocality2 && sublocality2 !== city ? sublocality2 : "") ||
    (sublocality3 && sublocality3 !== city ? sublocality3 : "") ||
    "";

  let cross = intersection || "";
  if (!cross && sublocality3 && sublocality3 !== area && isCrossOrMainName(sublocality3)) {
    cross = sublocality3;
  } else if (!cross && sublocality2 && sublocality2 !== area && isCrossOrMainName(sublocality2)) {
    cross = sublocality2;
  }

  const landmark = pointOfInterest || "";

  // Clean Indian 6-digit PIN if applicable; never invent a missing PIN
  const cleanDigits = postalCode.replace(/\D/g, "");
  const validPostal =
    country.toLowerCase() === "india" || !country
      ? cleanDigits.length === 6
        ? cleanDigits
        : postalCode || undefined
      : postalCode || undefined;

  const line1Parts: string[] = [];
  if (doorNo) line1Parts.push(doorNo);
  if (buildingName && !doorNo.includes(buildingName)) line1Parts.push(buildingName);
  if (street && !line1Parts.includes(street)) line1Parts.push(street);
  const addressLine1 = line1Parts.length > 0 ? line1Parts.join(", ") : undefined;

  const line2Parts: string[] = [];
  if (cross) line2Parts.push(cross);
  if (sublocality && sublocality !== area && !line2Parts.includes(sublocality) && (!addressLine1 || !addressLine1.includes(sublocality))) {
    line2Parts.push(sublocality);
  }
  if (area && !line2Parts.includes(area) && (!addressLine1 || !addressLine1.includes(area))) line2Parts.push(area);
  if (landmark && !line2Parts.includes(landmark) && (!addressLine1 || !addressLine1.includes(landmark))) {
    line2Parts.push(`Near ${landmark}`);
  }
  const addressLine2 = line2Parts.length > 0 ? line2Parts.join(", ") : undefined;

  return {
    doorNo: doorNo || undefined,
    buildingName: buildingName || undefined,
    street: street || undefined,
    cross: cross || undefined,
    area: area || undefined,
    sublocality: sublocality || undefined,
    locality: locality || undefined,
    landmark: landmark || undefined,
    sublocality1: sublocality1 || undefined,
    sublocality2: sublocality2 || undefined,
    sublocality3: sublocality3 || undefined,
    neighborhood: neighborhood || undefined,
    city,
    district,
    state: adminArea1 || "",
    postalCode: validPostal,
    country: country || "",
    addressLine1,
    addressLine2,
    candidateAreas,
    hasMissingDoorNo: Boolean(!doorNo && !buildingName),
  };
}

const isPlaceholderKey = (val: string): boolean => {
  const lower = val.toLowerCase();
  return !lower || lower.startsWith("your_") || lower.includes("replace_with") || lower === "changeme";
};

function redactKeyFromMessage(msg: string, apiKey?: string): string {
  let cleaned = String(msg || "");
  if (apiKey) {
    cleaned = cleaned.split(apiKey).join("[REDACTED]");
  }
  return cleaned.replace(/key=[^&\s]+/gi, "key=[REDACTED]");
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

class BoundedTtlCache<T> {
  private map = new Map<string, CacheEntry<T>>();
  constructor(private readonly maxEntries: number, private readonly defaultTtlMs: number) {}

  get(key: string): T | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.map.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T, ttlMs = this.defaultTtlMs) {
    if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) this.map.delete(oldestKey);
    }
    this.map.set(key, { value, expiresAt: Date.now() + ttlMs });
  }

  clear() {
    this.map.clear();
  }
}

const reverseGeocodeCache = new BoundedTtlCache<{ results: any[]; status: string }>(400, 10 * 60 * 1000);
const nearestRoadsCache = new BoundedTtlCache<NearestRoadResult>(300, 10 * 60 * 1000);
const routeCache = new BoundedTtlCache<RouteResult>(300, 2 * 60 * 1000);

async function withTransientRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: any;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err: any) {
      lastError = err;
      const status = err?.response?.status;
      const code = err?.code;
      const isTransient =
        status === 500 ||
        status === 502 ||
        status === 503 ||
        status === 504 ||
        code === "ECONNRESET" ||
        code === "ETIMEDOUT";
      if (!isTransient || attempt === maxRetries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 150 * (attempt + 1)));
    }
  }
  throw lastError;
}

function extractRouteSteps(legs: any[] = []): RouteStep[] {
  const steps: RouteStep[] = [];
  for (const leg of legs || []) {
    for (const st of leg?.steps || []) {
      const instruction = st?.navigationInstruction?.instructions || "";
      const maneuver = st?.navigationInstruction?.maneuver || undefined;
      const distanceMeters = Number(st?.distanceMeters || 0);
      const durationSeconds = parseDurationSeconds(st?.staticDuration || st?.duration);
      const distanceText = st?.localizedValues?.distance?.text || undefined;
      const durationText = st?.localizedValues?.staticDuration?.text || st?.localizedValues?.duration?.text || undefined;
      // Extract road name heuristically from navigation instruction ("Turn right onto Vishwashanti Rd")
      let roadName: string | undefined;
      const ontoMatch = instruction.match(/\b(?:onto|on|along|toward|via)\s+([^,\n]+)/i);
      if (ontoMatch?.[1]) {
        roadName = ontoMatch[1].trim();
      }
      steps.push({
        instruction: instruction || (maneuver ? maneuver.replace(/_/g, " ").toLowerCase() : "Continue"),
        maneuver,
        roadName,
        distanceMeters,
        durationSeconds,
        distanceText,
        durationText,
      });
    }
  }
  return steps;
}

export class GoogleMapsService {
  static clearCaches() {
    reverseGeocodeCache.clear();
    nearestRoadsCache.clear();
    routeCache.clear();
  }

  static getServerApiKey(): string {
    const raw = (
      process.env.GOOGLE_MAPS_SERVER_API_KEY ||
      process.env.GOOGLE_MAPS_API_KEY ||
      ""
    ).trim();
    return isPlaceholderKey(raw) ? "" : raw;
  }

  static isGeocodingEnabled(): boolean {
    return (process.env.GOOGLE_MAPS_GEOCODING_ENABLED || "true").toLowerCase() !== "false" && Boolean(this.getServerApiKey());
  }

  static isRoutesEnabled(): boolean {
    return (process.env.GOOGLE_MAPS_ROUTES_ENABLED || "true").toLowerCase() !== "false" && Boolean(this.getServerApiKey());
  }

  static isRoadsEnabled(): boolean {
    return (process.env.GOOGLE_MAPS_ROADS_ENABLED || "true").toLowerCase() !== "false" && Boolean(this.getServerApiKey());
  }

  static validateStartupConfig(): {
    configured: boolean;
    geocodingEnabled: boolean;
    routesEnabled: boolean;
    roadsEnabled: boolean;
  } {
    const hasKey = Boolean(this.getServerApiKey());
    const status = {
      configured: hasKey,
      geocodingEnabled: this.isGeocodingEnabled(),
      routesEnabled: this.isRoutesEnabled(),
      roadsEnabled: this.isRoadsEnabled(),
    };
    if (!hasKey) {
      logger.warn("[GoogleMapsService] GOOGLE_MAPS_SERVER_API_KEY is missing or unset; Maps Platform server APIs will fall back cleanly.");
    } else {
      logger.info(`[GoogleMapsService] Server configuration verified (geocoding=${status.geocodingEnabled}, routes=${status.routesEnabled}, roads=${status.roadsEnabled}).`);
    }
    return status;
  }

  static getNavigationUrl(destination: LatLng, travelMode: GoogleTravelMode = "TWO_WHEELER"): string {
    const modeParam = travelMode === "BICYCLE" ? "bicycling" : travelMode === "TWO_WHEELER" ? "two-wheeler" : "driving";
    return `https://www.google.com/maps/dir/?api=1&destination=${destination.lat},${destination.lng}&travelmode=${modeParam}`;
  }

  static getTurnByTurnUrl(
    origin: LatLng,
    destination: LatLng,
    travelMode: GoogleTravelMode = "TWO_WHEELER"
  ): string {
    const modeParam = travelMode === "BICYCLE" ? "bicycling" : travelMode === "TWO_WHEELER" ? "two-wheeler" : "driving";
    return `https://www.google.com/maps/dir/?api=1&origin=${origin.lat},${origin.lng}&destination=${destination.lat},${destination.lng}&travelmode=${modeParam}`;
  }

  /**
   * Routes API (v2:computeRoutes) with TWO_WHEELER preference, traffic-aware routing,
   * route steps, alternative routes, and honest failure reporting (never pretends straight-line is driving distance).
   */
  static async calculateRoute(
    origin: LatLng,
    destination: LatLng,
    options?: { vehicleType?: string | null; avoidTolls?: boolean; includeAlternatives?: boolean; bypassCache?: boolean }
  ): Promise<RouteResult> {
    const straightLineDistanceKm = haversineStraightLineKm(origin, destination);
    const apiKey = this.getServerApiKey();
    const desiredMode = mapVehicleTypeToTravelMode(options?.vehicleType);

    const pickupNav = this.getNavigationUrl(origin, desiredMode);
    const dropoffNav = this.getNavigationUrl(destination, desiredMode);
    const fullRouteNav = this.getTurnByTurnUrl(origin, destination, desiredMode);

    if (
      !Number.isFinite(origin.lat) ||
      !Number.isFinite(origin.lng) ||
      !Number.isFinite(destination.lat) ||
      !Number.isFinite(destination.lng) ||
      Math.abs(origin.lat) > 90 ||
      Math.abs(origin.lng) > 180 ||
      Math.abs(destination.lat) > 90 ||
      Math.abs(destination.lng) > 180
    ) {
      return {
        distanceKm: 0,
        roadDistanceKm: null,
        straightLineDistanceKm: 0,
        durationMins: 0,
        isEstimatedFallback: true,
        travelModeUsed: "FALLBACK",
        source: "FALLBACK_CALCULATION",
        providerApi: "FALLBACK",
        routeStatus: "ERROR",
        warningMessage: "Invalid origin or destination coordinates.",
        navigationUrl: fullRouteNav,
        pickupNavigationUrl: pickupNav,
        dropoffNavigationUrl: dropoffNav,
      };
    }

    const cacheKey = `${origin.lat.toFixed(4)},${origin.lng.toFixed(4)}->${destination.lat.toFixed(4)},${destination.lng.toFixed(4)}:${desiredMode}:${Boolean(options?.avoidTolls)}:${Boolean(options?.includeAlternatives)}`;

    if (apiKey && this.isRoutesEnabled()) {
      if (!options?.bypassCache) {
        const cached = routeCache.get(cacheKey);
        if (cached) return cached;
      }

      // Ordered attempts: requested travel mode (e.g. TWO_WHEELER) with traffic, then DRIVE with traffic, then DRIVE without traffic
      const attempts: Array<{ mode: GoogleTravelMode; traffic: "TRAFFIC_AWARE" | "TRAFFIC_UNAWARE" }> = [
        { mode: desiredMode, traffic: "TRAFFIC_AWARE" },
      ];
      if (desiredMode === "TWO_WHEELER") {
        attempts.push({ mode: "DRIVE", traffic: "TRAFFIC_AWARE" });
      }
      attempts.push({ mode: "DRIVE", traffic: "TRAFFIC_UNAWARE" });

      let lastStatus: RouteResult["routeStatus"] = "UNAVAILABLE";
      let lastErrorMsg = "";

      for (let i = 0; i < attempts.length; i++) {
        const attempt = attempts[i];
        try {
          const body: any = {
            origin: {
              location: {
                latLng: { latitude: Number(origin.lat), longitude: Number(origin.lng) },
              },
            },
            destination: {
              location: {
                latLng: { latitude: Number(destination.lat), longitude: Number(destination.lng) },
              },
            },
            travelMode: attempt.mode,
            units: "METRIC",
            computeAlternativeRoutes: Boolean(options?.includeAlternatives),
          };

          if (attempt.mode !== "BICYCLE") {
            body.routingPreference = attempt.traffic;
          }
          if (options?.avoidTolls && attempt.mode !== "BICYCLE") {
            body.routeModifiers = { avoidTolls: true };
          }

          const response = await withTransientRetry(() =>
            axios.post(
              "https://routes.googleapis.com/directions/v2:computeRoutes",
              body,
              {
                timeout: 5500,
                headers: {
                  "Content-Type": "application/json",
                  "X-Goog-Api-Key": apiKey,
                  "X-Goog-FieldMask":
                    "routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.description,routes.routeLabels,routes.legs.duration,routes.legs.distanceMeters,routes.legs.steps.distanceMeters,routes.legs.steps.staticDuration,routes.legs.steps.navigationInstruction,routes.legs.steps.localizedValues,routes.travelAdvisory",
                },
              }
            )
          );

          const resStatus = response?.status;
          if (resStatus === 429) {
            lastStatus = "QUOTA_EXCEEDED";
            lastErrorMsg = redactKeyFromMessage(
              response?.data?.error?.message || "Google Routes API quota exceeded.",
              apiKey
            );
            break;
          }
          if (resStatus === 401 || resStatus === 403) {
            lastStatus = "INVALID_KEY";
            lastErrorMsg = "Google Routes API key is invalid or unauthorized.";
            break;
          }

          const routesList = Array.isArray(response.data?.routes) ? response.data.routes : [];
          const route = routesList[0];
          if (route && typeof route.distanceMeters === "number") {
            const roadDistKm = Math.max(0.1, Math.round((route.distanceMeters / 1000) * 100) / 100);
            const durationSec = parseDurationSeconds(route.duration);
            const staticDurationSec = parseDurationSeconds(route.staticDuration);
            const usedFallbackMode = attempt.mode !== desiredMode;
            const steps = extractRouteSteps(route.legs);
            const alternativeRoutes: AlternativeRouteSummary[] = routesList.slice(1).map((alt: any, idx: number) => ({
              routeIndex: idx + 1,
              description: alt?.description || undefined,
              distanceKm: Math.max(0.1, Math.round((Number(alt?.distanceMeters || 0) / 1000) * 100) / 100),
              durationMins: Math.max(1, Math.round(parseDurationSeconds(alt?.duration) / 60)),
              polyline: alt?.polyline?.encodedPolyline || undefined,
              routeLabels: Array.isArray(alt?.routeLabels) ? alt.routeLabels : undefined,
            }));

            const result: RouteResult = {
              distanceKm: roadDistKm,
              roadDistanceKm: roadDistKm,
              straightLineDistanceKm,
              durationMins: Math.max(1, Math.round(durationSec / 60)),
              staticDurationMins: staticDurationSec > 0 ? Math.max(1, Math.round(staticDurationSec / 60)) : undefined,
              polyline: route.polyline?.encodedPolyline,
              steps: steps.length > 0 ? steps : undefined,
              alternativeRoutes: alternativeRoutes.length > 0 ? alternativeRoutes : undefined,
              routeDescription: route.description || undefined,
              routeLabels: Array.isArray(route.routeLabels) ? route.routeLabels : undefined,
              isEstimatedFallback: false,
              travelModeUsed: attempt.mode,
              source: "GOOGLE_MAPS",
              providerApi: "ROUTES_API",
              routeStatus: usedFallbackMode ? "REGIONAL_FALLBACK" : "OK",
              warningMessage: usedFallbackMode
                ? `${desiredMode} routing is unavailable in this zone; calculated using ${attempt.mode} road network.`
                : undefined,
              navigationUrl: this.getTurnByTurnUrl(origin, destination, attempt.mode),
              pickupNavigationUrl: this.getNavigationUrl(origin, attempt.mode),
              dropoffNavigationUrl: this.getNavigationUrl(destination, attempt.mode),
            };

            routeCache.set(cacheKey, result);
            return result;
          }

          lastStatus = "UNAVAILABLE";
          lastErrorMsg = `Routes API returned no routes for ${attempt.mode}.`;
        } catch (err: any) {
          const httpStatus = err?.response?.status;
          const apiErrMsg = redactKeyFromMessage(
            err?.response?.data?.error?.message || err?.message || "Unknown Routes API error",
            apiKey
          );
          if (httpStatus === 429 || String(apiErrMsg).toLowerCase().includes("quota")) {
            lastStatus = "QUOTA_EXCEEDED";
            lastErrorMsg = "Google Routes API quota exceeded.";
            logger.warn(`[GoogleMapsService] Routes API quota exceeded: ${apiErrMsg}`);
            break;
          }
          if (httpStatus === 401 || httpStatus === 403 || String(apiErrMsg).toLowerCase().includes("api key")) {
            lastStatus = "INVALID_KEY";
            lastErrorMsg = "Google Routes API key is invalid or unauthorized.";
            logger.warn(`[GoogleMapsService] Routes API auth error: ${apiErrMsg}`);
            break;
          }
          lastStatus = "ERROR";
          lastErrorMsg = apiErrMsg;
          logger.warn(
            `[GoogleMapsService] Routes API attempt (${attempt.mode}/${attempt.traffic}) failed: ${apiErrMsg}`
          );
        }
      }

      // If all API attempts failed, return honest fallback: roadDistanceKm is null (not straight-line)
      const distKm = haversineDistanceKm(origin, destination);
      const estimatedMinutes = Math.max(5, Math.round((distKm / 25) * 60));

      return {
        distanceKm: Math.max(0.5, distKm),
        roadDistanceKm: null,
        straightLineDistanceKm,
        durationMins: estimatedMinutes,
        isEstimatedFallback: true,
        travelModeUsed: "FALLBACK",
        source: "FALLBACK_CALCULATION",
        providerApi: "FALLBACK",
        routeStatus: lastStatus,
        warningMessage: lastErrorMsg || "Routes API unavailable; driving route could not be computed.",
        navigationUrl: fullRouteNav,
        pickupNavigationUrl: pickupNav,
        dropoffNavigationUrl: dropoffNav,
      };
    }

    // Fallback when API key is not configured
    const distKm = haversineDistanceKm(origin, destination);
    const estimatedMinutes = Math.max(5, Math.round((distKm / 25) * 60));

    return {
      distanceKm: Math.max(0.5, distKm),
      roadDistanceKm: null,
      straightLineDistanceKm,
      durationMins: estimatedMinutes,
      isEstimatedFallback: true,
      travelModeUsed: "FALLBACK",
      source: "FALLBACK_CALCULATION",
      providerApi: "FALLBACK",
      routeStatus: "UNAVAILABLE",
      warningMessage: "Google Maps server key not configured; driving route unavailable.",
      navigationUrl: fullRouteNav,
      pickupNavigationUrl: pickupNav,
      dropoffNavigationUrl: dropoffNav,
    };
  }

  /**
   * Compute Route Matrix through Google Routes API (v2:computeRouteMatrix).
   * Compares real road distance and traffic-aware travel time for rider assignment.
   */
  static async computeRouteMatrix(
    origins: LatLng[],
    destinations: LatLng[],
    options?: { vehicleType?: string | null }
  ): Promise<RouteMatrixEntry[]> {
    if (origins.length === 0 || destinations.length === 0) return [];
    const apiKey = this.getServerApiKey();
    const desiredMode = mapVehicleTypeToTravelMode(options?.vehicleType);

    if (!apiKey || !this.isRoutesEnabled()) {
      return this.fallbackRouteMatrix(origins, destinations);
    }

    // Routes API TRAFFIC_AWARE matrix supports up to 100 elements per request.
    // Batch origins so originsChunk.length * destinations.length <= 100 (and <= 25 origins).
    const maxOriginsPerBatch = Math.max(1, Math.min(25, Math.floor(100 / Math.max(1, destinations.length))));
    const allResults: RouteMatrixEntry[] = [];

    for (let offset = 0; offset < origins.length; offset += maxOriginsPerBatch) {
      const originBatch = origins.slice(offset, offset + maxOriginsPerBatch);
      const batchEntries = await this.executeRouteMatrixBatch(originBatch, destinations, offset, desiredMode, apiKey);
      allResults.push(...batchEntries);
    }

    return allResults;
  }

  private static async executeRouteMatrixBatch(
    originBatch: LatLng[],
    destinations: LatLng[],
    originIndexOffset: number,
    desiredMode: GoogleTravelMode,
    apiKey: string
  ): Promise<RouteMatrixEntry[]> {
    const modesToTry: GoogleTravelMode[] = desiredMode === "TWO_WHEELER" ? ["TWO_WHEELER", "DRIVE"] : [desiredMode];

    for (const mode of modesToTry) {
      try {
        const body: any = {
          origins: originBatch.map((o) => ({
            waypoint: { location: { latLng: { latitude: Number(o.lat), longitude: Number(o.lng) } } },
          })),
          destinations: destinations.map((d) => ({
            waypoint: { location: { latLng: { latitude: Number(d.lat), longitude: Number(d.lng) } } },
          })),
          travelMode: mode,
        };

        if (mode !== "BICYCLE") {
          body.routingPreference = "TRAFFIC_AWARE";
        }

        const response = await axios.post(
          "https://routes.googleapis.com/distanceMatrix/v2:computeRouteMatrix",
          body,
          {
            timeout: 5000,
            headers: {
              "Content-Type": "application/json",
              "X-Goog-Api-Key": apiKey,
              "X-Goog-FieldMask": "originIndex,destinationIndex,status,condition,distanceMeters,duration",
            },
          }
        );

        const rows = Array.isArray(response.data) ? response.data : [];
        const validRows = rows.filter(
          (r: any) => r.condition === "ROUTE_EXISTS" && typeof r.distanceMeters === "number"
        );

        if (validRows.length > 0) {
          return validRows.map((r: any) => ({
            originIndex: originIndexOffset + Number(r.originIndex || 0),
            destinationIndex: Number(r.destinationIndex || 0),
            distanceMeters: Number(r.distanceMeters),
            durationSeconds: parseDurationSeconds(r.duration),
            condition: String(r.condition),
            travelModeUsed: mode,
          }));
        }
      } catch (err: any) {
        logger.warn(`[GoogleMapsService] Route Matrix (${mode}) error: ${err?.response?.data?.error?.message || err?.message}`);
      }
    }

    // Fallback for this batch
    return this.fallbackRouteMatrix(originBatch, destinations).map((entry) => ({
      ...entry,
      originIndex: entry.originIndex + originIndexOffset,
    }));
  }

  private static fallbackRouteMatrix(origins: LatLng[], destinations: LatLng[]): RouteMatrixEntry[] {
    const entries: RouteMatrixEntry[] = [];
    origins.forEach((o, oi) => {
      destinations.forEach((d, di) => {
        const roadKm = haversineDistanceKm(o, d);
        const distanceMeters = Math.round(roadKm * 1000);
        const durationSeconds = Math.max(60, Math.round((roadKm / 25) * 3600));
        entries.push({
          originIndex: oi,
          destinationIndex: di,
          distanceMeters,
          durationSeconds,
          condition: "FALLBACK_ESTIMATE",
          travelModeUsed: "FALLBACK",
        });
      });
    });
    return entries;
  }

  /**
   * Places API (New): Autocomplete
   * Supports houses, buildings, streets, main/cross roads, apartments, localities, landmarks & businesses.
   * Uses strict FieldMask and Session Tokens for cost optimization.
   */
  static async autocompletePlaces(
    input: string,
    options?: {
      sessionToken?: string;
      cityHint?: string;
      latitude?: number;
      longitude?: number;
      radiusMeters?: number;
    }
  ): Promise<{ suggestions: PlaceAutocompletePrediction[]; error?: string }> {
    const query = input.trim();
    if (!query || query.length < 2) {
      return { suggestions: [] };
    }

    const apiKey = this.getServerApiKey();
    if (!apiKey) {
      return { suggestions: [], error: "GOOGLE_MAPS_KEY_MISSING" };
    }

    try {
      const effectiveInput =
        options?.cityHint && !query.toLowerCase().includes(options.cityHint.toLowerCase())
          ? `${query}, ${options.cityHint}`
          : query;

      const body: any = {
        input: effectiveInput,
        includedRegionCodes: ["in"],
        languageCode: "en",
      };

      if (options?.sessionToken) {
        body.sessionToken = options.sessionToken;
      }

      if (
        typeof options?.latitude === "number" &&
        typeof options?.longitude === "number" &&
        Number.isFinite(options.latitude) &&
        Number.isFinite(options.longitude)
      ) {
        body.locationBias = {
          circle: {
            center: {
              latitude: options.latitude,
              longitude: options.longitude,
            },
            radius: options.radiusMeters || 25000,
          },
        };
      }

      const response = await axios.post(
        "https://places.googleapis.com/v1/places:autocomplete",
        body,
        {
          timeout: 4500,
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": apiKey,
            "X-Goog-FieldMask":
              "suggestions.placePrediction.placeId,suggestions.placePrediction.place,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types",
          },
        }
      );

      const rawSuggestions = Array.isArray(response.data?.suggestions) ? response.data.suggestions : [];
      const suggestions: PlaceAutocompletePrediction[] = rawSuggestions
        .filter((s: any) => s?.placePrediction?.placeId)
        .slice(0, 8)
        .map((s: any) => {
          const p = s.placePrediction;
          const mainText = p.structuredFormat?.mainText?.text || p.text?.text || "";
          const secondaryText = p.structuredFormat?.secondaryText?.text || "";
          const formattedAddress = p.text?.text || [mainText, secondaryText].filter(Boolean).join(", ");
          return {
            placeId: String(p.placeId),
            placeResourceName: p.place,
            formattedAddress,
            mainText,
            secondaryText,
            types: Array.isArray(p.types) ? p.types : [],
            isGooglePlace: true,
          };
        });

      return { suggestions };
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const msg = err?.response?.data?.error?.message || err?.message || "Places Autocomplete error";
      logger.warn(`[GoogleMapsService] Places Autocomplete (New) failed (${httpStatus || "ERR"}): ${msg}`);
      return {
        suggestions: [],
        error: httpStatus === 429 ? "QUOTA_EXCEEDED" : "PLACES_AUTOCOMPLETE_ERROR",
      };
    }
  }

  /**
   * Places API (New): Place Details
   * Consumes the same sessionToken as Autocomplete to bundle billing, with strict FieldMask.
   */
  static async getPlaceDetails(
    placeId: string,
    sessionToken?: string
  ): Promise<{ place: PlaceDetailsResult | null; error?: string }> {
    const cleanId = placeId.trim().replace(/^places\//, "");
    if (!cleanId) return { place: null, error: "INVALID_PLACE_ID" };

    const apiKey = this.getServerApiKey();
    if (!apiKey) {
      return { place: null, error: "GOOGLE_MAPS_KEY_MISSING" };
    }

    try {
      const url = `https://places.googleapis.com/v1/places/${encodeURIComponent(cleanId)}`;
      const response = await axios.get(url, {
        timeout: 4500,
        params: sessionToken ? { sessionToken, languageCode: "en" } : { languageCode: "en" },
        headers: {
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask": "id,displayName,formattedAddress,location,addressComponents,types",
        },
      });

      const data = response.data;
      const lat = data?.location?.latitude;
      const lng = data?.location?.longitude;
      if (typeof lat !== "number" || typeof lng !== "number") {
        return { place: null, error: "MISSING_COORDINATES" };
      }

      const displayName = data?.displayName?.text || undefined;
      const types: string[] = Array.isArray(data?.types) ? data.types : [];
      const parsed = parseGoogleAddressComponents(data?.addressComponents || [], {
        displayName,
        types,
      });

      return {
        place: {
          placeId: String(data.id || cleanId),
          displayName,
          formattedAddress: data.formattedAddress || [parsed.addressLine1, parsed.addressLine2, parsed.city, parsed.state, parsed.postalCode].filter(Boolean).join(", "),
          latitude: Number(lat.toFixed(6)),
          longitude: Number(lng.toFixed(6)),
          types,
          ...parsed,
        },
      };
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const msg = err?.response?.data?.error?.message || err?.message || "Place Details error";
      logger.warn(`[GoogleMapsService] Place Details (New) failed (${httpStatus || "ERR"}): ${msg}`);
      return {
        place: null,
        error: httpStatus === 429 ? "QUOTA_EXCEEDED" : "PLACE_DETAILS_ERROR",
      };
    }
  }

  /**
   * Roads API (v1/nearestRoads):
   * Identifies the nearest road segment for a coordinate WITHOUT moving the user's selected pin.
   * Only used for road-name identification when Geocoding API lacks a `route` component.
   */
  static async getNearestRoads(point: LatLng): Promise<NearestRoadResult> {
    if (
      !Number.isFinite(point.lat) ||
      !Number.isFinite(point.lng) ||
      Math.abs(point.lat) > 90 ||
      Math.abs(point.lng) > 180
    ) {
      return { status: "ERROR", error: "Invalid GPS coordinates." };
    }

    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isRoadsEnabled()) {
      return { status: "DISABLED", error: "Google Roads API is unavailable or disabled." };
    }

    const cacheKey = `${Number(point.lat).toFixed(5)},${Number(point.lng).toFixed(5)}`;
    const cached = nearestRoadsCache.get(cacheKey);
    if (cached) return cached;

    try {
      const response = await withTransientRetry(() =>
        axios.get("https://roads.googleapis.com/v1/nearestRoads", {
          timeout: 3500,
          params: {
            points: `${Number(point.lat).toFixed(6)},${Number(point.lng).toFixed(6)}`,
            key: apiKey,
          },
        })
      );

      const snappedPoints = Array.isArray(response.data?.snappedPoints) ? response.data.snappedPoints : [];
      if (snappedPoints.length === 0) {
        return { status: "ZERO_RESULTS" };
      }

      const first = snappedPoints[0];
      const snappedLat = first?.location?.latitude;
      const snappedLng = first?.location?.longitude;
      const snappedPoint =
        typeof snappedLat === "number" && typeof snappedLng === "number"
          ? { lat: Number(snappedLat.toFixed(6)), lng: Number(snappedLng.toFixed(6)) }
          : undefined;
      const placeId = first?.placeId ? String(first.placeId) : undefined;
      const distanceMeters = snappedPoint ? haversineDistanceMeters(point, snappedPoint) : undefined;

      let roadName: string | undefined;
      if (placeId) {
        const placeRes = await this.getPlaceDetails(placeId);
        roadName = placeRes.place?.street || placeRes.place?.displayName || undefined;
      }

      const result: NearestRoadResult = {
        status: "OK",
        snappedPoint,
        placeId,
        roadName,
        distanceMeters,
      };
      nearestRoadsCache.set(cacheKey, result);
      return result;
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const msg = redactKeyFromMessage(err?.response?.data?.error?.message || err?.message || "Nearest Roads error", apiKey);
      if (httpStatus === 429 || msg.toLowerCase().includes("quota")) {
        return { status: "QUOTA_EXCEEDED", error: "Google Roads API quota exceeded." };
      }
      if (httpStatus === 401 || httpStatus === 403) {
        return { status: "INVALID_KEY", error: "Google Roads API key is invalid or unauthorized." };
      }
      logger.debug(`[GoogleMapsService] Roads API getNearestRoads failed: ${msg}`);
      return { status: "ERROR", error: msg };
    }
  }

  /**
   * Roads API (v1/snapToRoads):
   * Strictly for snapping recorded moving rider GPS paths to roads with optional interpolation.
   * NEVER use on stationary pickup or drop-off entrance pins.
   */
  static async snapRiderPathToRoads(
    points: LatLng[],
    options?: { interpolate?: boolean }
  ): Promise<LatLng[]> {
    if (!Array.isArray(points) || points.length < 2) return points;
    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isRoadsEnabled()) return points;

    // Roads API accepts up to 100 points per request
    const bounded = points.slice(-100);
    const pathParam = bounded.map((p) => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`).join("|");

    try {
      const response = await withTransientRetry(() =>
        axios.get("https://roads.googleapis.com/v1/snapToRoads", {
          timeout: 3500,
          params: {
            path: pathParam,
            interpolate: options?.interpolate ?? true,
            key: apiKey,
          },
        })
      );

      const snapped = response.data?.snappedPoints;
      if (Array.isArray(snapped) && snapped.length > 0) {
        return snapped
          .filter((pt: any) => typeof pt?.location?.latitude === "number" && typeof pt?.location?.longitude === "number")
          .map((pt: any) => ({
            lat: Number(pt.location.latitude.toFixed(6)),
            lng: Number(pt.location.longitude.toFixed(6)),
          }));
      }
    } catch (err: any) {
      const msg = redactKeyFromMessage(err?.message || "Snap to roads error", apiKey);
      logger.debug(`[GoogleMapsService] Roads API snapRiderPathToRoads skipped: ${msg}`);
    }

    return points;
  }

  /**
   * Geocoding API: Reverse geocode exact coordinates without key leakage or unvalidated inputs.
   */
  static async reverseGeocode(
    latitude: number,
    longitude: number,
    options?: { bypassCache?: boolean }
  ): Promise<{ results: any[]; status: string; error?: string }> {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180 ||
      (latitude === 0 && longitude === 0)
    ) {
      return { results: [], status: "INVALID_COORDINATES", error: "Invalid GPS coordinates." };
    }

    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isGeocodingEnabled()) {
      return { results: [], status: "DISABLED", error: "Google Geocoding API is unavailable or disabled." };
    }

    const cacheKey = `${Number(latitude).toFixed(5)},${Number(longitude).toFixed(5)}`;
    if (!options?.bypassCache) {
      const cached = reverseGeocodeCache.get(cacheKey);
      if (cached) return cached;
    }

    try {
      const response = await withTransientRetry(() =>
        axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
          timeout: 4500,
          params: {
            latlng: `${latitude},${longitude}`,
            language: "en",
            key: apiKey,
          },
        })
      );
      const data = response.data || {};
      if (data.status === "OK" && Array.isArray(data.results)) {
        const result = { results: data.results, status: "OK" };
        reverseGeocodeCache.set(cacheKey, result);
        return result;
      }
      if (data.status === "OVER_QUERY_LIMIT") {
        logger.warn("[GoogleMapsService] Geocoding API quota exceeded.");
        return { results: [], status: "OVER_QUERY_LIMIT", error: "Geocoding API quota exceeded." };
      }
      if (data.status === "REQUEST_DENIED") {
        const msg = redactKeyFromMessage(data.error_message || "Geocoding API request denied.", apiKey);
        logger.warn(`[GoogleMapsService] Geocoding API request denied: ${msg}`);
        return { results: [], status: "REQUEST_DENIED", error: msg };
      }
      return { results: [], status: String(data.status || "ZERO_RESULTS"), error: data.error_message };
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      const safeMsg = redactKeyFromMessage(err?.message || "Reverse geocode error", apiKey);
      logger.warn(`[GoogleMapsService] Reverse geocode request failed (${httpStatus || "ERR"}): ${safeMsg}`);
      return {
        results: [],
        status: httpStatus === 429 ? "QUOTA_EXCEEDED" : httpStatus === 401 || httpStatus === 403 ? "REQUEST_DENIED" : "ERROR",
        error: safeMsg,
      };
    }
  }

  /**
   * Geocoding API: Forward geocode an address string (never injects a hardcoded city).
   */
  static async geocodeAddress(address: string, cityHint?: string): Promise<LatLng | null> {
    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isGeocodingEnabled() || !address.trim()) {
      return null;
    }

    try {
      const parts = [address.trim()];
      if (cityHint?.trim() && !address.toLowerCase().includes(cityHint.trim().toLowerCase())) {
        parts.push(cityHint.trim());
      }
      parts.push("India");

      const response = await withTransientRetry(() =>
        axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
          timeout: 4000,
          params: {
            address: parts.join(", "),
            components: "country:IN",
            language: "en",
            key: apiKey,
          },
        })
      );

      if (
        response.data &&
        response.data.status === "OK" &&
        response.data.results?.length > 0
      ) {
        const loc = response.data.results[0].geometry.location;
        return {
          lat: loc.lat,
          lng: loc.lng,
        };
      }
    } catch (err: any) {
      logger.warn(`[GoogleMapsService] Geocode error: ${redactKeyFromMessage(err?.message || "", apiKey)}`);
    }

    return null;
  }
}
