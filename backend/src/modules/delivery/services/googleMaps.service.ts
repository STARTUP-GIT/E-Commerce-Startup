import axios from "axios";
import { logger } from "../../../config/logger.js";

export interface LatLng {
  lat: number;
  lng: number;
}

export type GoogleTravelMode = "TWO_WHEELER" | "DRIVE" | "BICYCLE";

export interface RouteResult {
  distanceKm: number;
  roadDistanceKm: number;
  straightLineDistanceKm: number;
  durationMins: number;
  staticDurationMins?: number;
  polyline?: string;
  travelModeUsed: GoogleTravelMode | "FALLBACK";
  source: "GOOGLE_MAPS" | "FALLBACK_CALCULATION";
  providerApi: "ROUTES_API" | "FALLBACK";
  routeStatus: "OK" | "REGIONAL_FALLBACK" | "UNAVAILABLE" | "QUOTA_EXCEEDED" | "ERROR";
  warningMessage?: string;
  navigationUrl: string;
  pickupNavigationUrl: string;
  dropoffNavigationUrl: string;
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
    const types: string[] = comp.types || [];
    const name: string = (comp.longText ?? comp.long_name ?? "").trim();
    if (!name) continue;

    if (types.includes("street_number") && !streetNumber) {
      streetNumber = name;
    } else if (types.includes("subpremise") && !subpremise) {
      subpremise = name;
    } else if (types.includes("premise") && !premise) {
      premise = name;
    } else if (types.includes("route") && !route) {
      route = name;
    } else if (types.includes("intersection") && !intersection) {
      intersection = name;
    } else if (types.includes("sublocality_level_3") && !sublocality3) {
      sublocality3 = name;
    } else if (types.includes("neighborhood") && !neighborhood) {
      neighborhood = name;
    } else if (types.includes("sublocality_level_2") && !sublocality2) {
      sublocality2 = name;
    } else if ((types.includes("sublocality_level_1") || types.includes("sublocality")) && !sublocality1) {
      sublocality1 = name;
    } else if (types.includes("locality") && !locality) {
      locality = name;
    } else if (types.includes("administrative_area_level_3") && !adminArea3) {
      adminArea3 = name;
    } else if (types.includes("administrative_area_level_2") && !adminArea2) {
      adminArea2 = name;
    } else if (types.includes("administrative_area_level_1") && !adminArea1) {
      adminArea1 = name;
    } else if (types.includes("postal_code") && !postalCode) {
      postalCode = name;
    } else if (types.includes("country") && !country) {
      country = name;
    } else if (
      (types.includes("point_of_interest") || types.includes("establishment") || types.includes("landmark")) &&
      !pointOfInterest
    ) {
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

  // Area: prefer specific layout (neighborhood or sublocality_level_2) over broad sublocality_level_1
  const city = locality || "";
  const district = adminArea2 || adminArea3 || locality || "";

  const candidateAreas: string[] = [];
  for (const cand of [neighborhood, sublocality2, sublocality1, sublocality3]) {
    if (cand && cand !== city && cand !== district && !candidateAreas.includes(cand)) {
      candidateAreas.push(cand);
    }
  }

  const area =
    (neighborhood && neighborhood !== city && neighborhood !== district ? neighborhood : "") ||
    (sublocality2 && sublocality2 !== city && sublocality2 !== district ? sublocality2 : "") ||
    (sublocality1 && sublocality1 !== city && sublocality1 !== district ? sublocality1 : "") ||
    candidateAreas[0] ||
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
    locality: locality || sublocality1 || area || undefined,
    landmark: landmark || undefined,
    sublocality1: sublocality1 || undefined,
    sublocality2: sublocality2 || undefined,
    sublocality3: sublocality3 || undefined,
    neighborhood: neighborhood || undefined,
    city,
    district,
    state: adminArea1 || "",
    postalCode: validPostal,
    country: country || "India",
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

export class GoogleMapsService {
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
   * regional availability verification, and graceful DRIVE / fallback handling.
   */
  static async calculateRoute(
    origin: LatLng,
    destination: LatLng,
    options?: { vehicleType?: string | null; avoidTolls?: boolean }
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
      !Number.isFinite(destination.lng)
    ) {
      return {
        distanceKm: 0,
        roadDistanceKm: 0,
        straightLineDistanceKm: 0,
        durationMins: 0,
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

    if (apiKey && this.isRoutesEnabled()) {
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
            computeAlternativeRoutes: false,
          };

          if (attempt.mode !== "BICYCLE") {
            body.routingPreference = attempt.traffic;
          }
          if (options?.avoidTolls && attempt.mode !== "BICYCLE") {
            body.routeModifiers = { avoidTolls: true };
          }

          const response = await axios.post(
            "https://routes.googleapis.com/directions/v2:computeRoutes",
            body,
            {
              timeout: 5000,
              headers: {
                "Content-Type": "application/json",
                "X-Goog-Api-Key": apiKey,
                "X-Goog-FieldMask":
                  "routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.legs.duration,routes.legs.distanceMeters,routes.travelAdvisory",
              },
            }
          );

          const route = response.data?.routes?.[0];
          if (route && typeof route.distanceMeters === "number") {
            const roadDistKm = Math.max(0.1, Math.round((route.distanceMeters / 1000) * 100) / 100);
            const durationSec = parseDurationSeconds(route.duration);
            const staticDurationSec = parseDurationSeconds(route.staticDuration);
            const usedFallbackMode = attempt.mode !== desiredMode;

            return {
              distanceKm: roadDistKm,
              roadDistanceKm: roadDistKm,
              straightLineDistanceKm,
              durationMins: Math.max(1, Math.round(durationSec / 60)),
              staticDurationMins: staticDurationSec > 0 ? Math.max(1, Math.round(staticDurationSec / 60)) : undefined,
              polyline: route.polyline?.encodedPolyline,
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
          }

          lastStatus = "UNAVAILABLE";
          lastErrorMsg = `Routes API returned no routes for ${attempt.mode}.`;
        } catch (err: any) {
          const httpStatus = err?.response?.status;
          const apiErrMsg = err?.response?.data?.error?.message || err?.message || "Unknown Routes API error";
          if (httpStatus === 429 || String(apiErrMsg).toLowerCase().includes("quota")) {
            lastStatus = "QUOTA_EXCEEDED";
            lastErrorMsg = "Google Routes API quota exceeded.";
            logger.warn(`[GoogleMapsService] Routes API quota exceeded: ${apiErrMsg}`);
            break;
          }
          lastStatus = "ERROR";
          lastErrorMsg = apiErrMsg;
          logger.warn(
            `[GoogleMapsService] Routes API attempt (${attempt.mode}/${attempt.traffic}) failed: ${apiErrMsg}`
          );
        }
      }

      // If all API attempts failed, return honest fallback with error metadata
      const distKm = haversineDistanceKm(origin, destination);
      const estimatedMinutes = Math.max(5, Math.round((distKm / 25) * 60));

      return {
        distanceKm: Math.max(0.5, distKm),
        roadDistanceKm: Math.max(0.5, distKm),
        straightLineDistanceKm,
        durationMins: estimatedMinutes,
        travelModeUsed: "FALLBACK",
        source: "FALLBACK_CALCULATION",
        providerApi: "FALLBACK",
        routeStatus: lastStatus,
        warningMessage: lastErrorMsg || "Routes API unavailable; using estimated road distance.",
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
      roadDistanceKm: Math.max(0.5, distKm),
      straightLineDistanceKm,
      durationMins: estimatedMinutes,
      travelModeUsed: "FALLBACK",
      source: "FALLBACK_CALCULATION",
      providerApi: "FALLBACK",
      routeStatus: "UNAVAILABLE",
      warningMessage: "Google Maps server key not configured; using estimated road distance.",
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
   * Roads API (v1/snapToRoads):
   * Strictly for snapping recorded moving rider GPS paths to roads.
   * NEVER use on stationary pickup or drop-off entrance pins.
   */
  static async snapRiderPathToRoads(points: LatLng[]): Promise<LatLng[]> {
    if (!Array.isArray(points) || points.length < 2) return points;
    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isRoadsEnabled()) return points;

    // Roads API accepts up to 100 points per request
    const bounded = points.slice(-100);
    const pathParam = bounded.map((p) => `${Number(p.lat).toFixed(6)},${Number(p.lng).toFixed(6)}`).join("|");

    try {
      const response = await axios.get("https://roads.googleapis.com/v1/snapToRoads", {
        timeout: 3500,
        params: {
          path: pathParam,
          interpolate: true,
          key: apiKey,
        },
      });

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
      logger.debug(`[GoogleMapsService] Roads API snapRiderPathToRoads skipped: ${err?.message}`);
    }

    return points;
  }

  /**
   * Geocoding API: Reverse geocode exact coordinates without key leakage or unvalidated inputs.
   */
  static async reverseGeocode(
    latitude: number,
    longitude: number
  ): Promise<{ results: any[]; status: string; error?: string }> {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      return { results: [], status: "INVALID_COORDINATES", error: "Invalid GPS coordinates." };
    }

    const apiKey = this.getServerApiKey();
    if (!apiKey || !this.isGeocodingEnabled()) {
      return { results: [], status: "DISABLED", error: "Google Geocoding API is unavailable or disabled." };
    }

    try {
      const response = await axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
        timeout: 4500,
        params: {
          latlng: `${latitude},${longitude}`,
          language: "en",
          key: apiKey,
        },
      });
      const data = response.data || {};
      if (data.status === "OK" && Array.isArray(data.results)) {
        return { results: data.results, status: "OK" };
      }
      if (data.status === "OVER_QUERY_LIMIT") {
        logger.warn("[GoogleMapsService] Geocoding API quota exceeded.");
        return { results: [], status: "OVER_QUERY_LIMIT", error: "Geocoding API quota exceeded." };
      }
      return { results: [], status: String(data.status || "ZERO_RESULTS"), error: data.error_message };
    } catch (err: any) {
      const httpStatus = err?.response?.status;
      logger.warn(`[GoogleMapsService] Reverse geocode request failed (${httpStatus || "ERR"}): ${err?.message}`);
      return {
        results: [],
        status: httpStatus === 429 ? "QUOTA_EXCEEDED" : "ERROR",
        error: err?.message,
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

      const url = `https://maps.googleapis.com/maps/api/geocode/json?address=${encodeURIComponent(
        parts.join(", ")
      )}&components=country:IN&language=en&key=${apiKey}`;
      const response = await axios.get(url, { timeout: 4000 });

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
      logger.warn(`[GoogleMapsService] Geocode error: ${err?.message}`);
    }

    return null;
  }
}
