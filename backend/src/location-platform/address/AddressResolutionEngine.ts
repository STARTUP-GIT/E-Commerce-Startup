import axios from "axios";
import { logger } from "../../config/logger.js";
import {
  isExactValidCoordinatePair,
  type AddressResolutionStatus,
  type StructuredAddress,
} from "../contracts.js";
import { haversineDistanceMeters } from "../spatial/SpatialGeometryEngine.js";

/**
 * System B — Address Resolution Engine
 *
 * Responsibilities ONLY:
 * - Google Places Autocomplete & Place Details
 * - Reverse geocoding coordinates to structured address fields
 * - Strict component mapping (never mix street/locality/district, never fabricate missing fields)
 *
 * STRICT INVARIANTS:
 * - NEVER modifies original or selected coordinates
 * - NEVER calls Roads API snapping to alter coordinates or fabricate missing road names
 * - NEVER injects default cities/districts (e.g., Mysuru/Karnataka) when Google fails
 */

const DISTRICT_ALIASES: Record<string, string> = {
  mysore: "Mysuru",
  "mysore district": "Mysuru",
  mysuru: "Mysuru",
  "mysuru district": "Mysuru",
  "mysuru city": "Mysuru",
  "mysore city": "Mysuru",
  bangalore: "Bengaluru Urban",
  "bangalore urban": "Bengaluru Urban",
  "bangalore rural": "Bengaluru Rural",
  "bangalore city": "Bengaluru Urban",
  bengaluru: "Bengaluru Urban",
  "bengaluru urban": "Bengaluru Urban",
  "bengaluru rural": "Bengaluru Rural",
  "bengaluru city": "Bengaluru Urban",
  belgaum: "Belagavi",
  "belgaum district": "Belagavi",
  belagavi: "Belagavi",
  bellary: "Ballari",
  ballari: "Ballari",
  bijapur: "Vijayapura",
  vijayapura: "Vijayapura",
  gulbarga: "Kalaburagi",
  kalaburagi: "Kalaburagi",
  chikmagalur: "Chikkamagaluru",
  chickmagalur: "Chikkamagaluru",
  chikkamagaluru: "Chikkamagaluru",
  tumkur: "Tumakuru",
  tumakuru: "Tumakuru",
  shimoga: "Shivamogga",
  shivamogga: "Shivamogga",
  mangalore: "Dakshina Kannada",
  mangaluru: "Dakshina Kannada",
  "dakshina kannada": "Dakshina Kannada",
  "uttara kannada": "Uttara Kannada",
  hubli: "Dharwad",
  hubballi: "Dharwad",
  dharwad: "Dharwad",
  coorg: "Kodagu",
  kodagu: "Kodagu",
  chamarajanagar: "Chamarajanagar",
  chamarajanagara: "Chamarajanagar",
  ramanagara: "Ramanagara",
  ramnagaram: "Ramanagara",
  vijayanagara: "Vijayanagara",
  vijayanagar: "Vijayanagara",
  hassan: "Hassan",
  haveri: "Haveri",
  mandya: "Mandya",
  udupi: "Udupi",
  yadgir: "Yadgir",
  raichur: "Raichur",
  koppal: "Koppal",
  kolar: "Kolar",
  gadag: "Gadag",
  davanagere: "Davanagere",
  chitradurga: "Chitradurga",
  chikkaballapur: "Chikkaballapur",
  bidar: "Bidar",
  bagalkote: "Bagalkote",
  bagalkot: "Bagalkote",
};

const DIVISION_FALLBACK_ALIASES: Record<string, string> = {
  "mysore division": "Mysuru",
  "mysuru division": "Mysuru",
  "bangalore division": "Bengaluru Urban",
  "bengaluru division": "Bengaluru Urban",
  "belgaum division": "Belagavi",
  "belagavi division": "Belagavi",
  "gulbarga division": "Kalaburagi",
  "kalaburagi division": "Kalaburagi",
};

export function canonicalizeDistrictName(rawName?: string, cityHint?: string): string {
  if (!rawName) return "";
  const trimmed = rawName.trim();
  const lower = trimmed.toLowerCase();
  if (DISTRICT_ALIASES[lower]) return DISTRICT_ALIASES[lower];
  if (DIVISION_FALLBACK_ALIASES[lower]) {
    if (cityHint?.trim()) {
      const cityLower = cityHint.trim().toLowerCase();
      if (DISTRICT_ALIASES[cityLower]) return DISTRICT_ALIASES[cityLower];
      return cityHint.trim();
    }
    return DIVISION_FALLBACK_ALIASES[lower];
  }
  const stripped = trimmed.replace(/\s+(district|dist\.?|taluk|taluka|city)$/i, "").trim();
  if (DISTRICT_ALIASES[stripped.toLowerCase()]) return DISTRICT_ALIASES[stripped.toLowerCase()];
  return stripped || trimmed;
}

function getServerGoogleKey(): string {
  const key = (process.env.GOOGLE_MAPS_SERVER_API_KEY || process.env.GOOGLE_MAPS_API_KEY || "").trim();
  const lower = key.toLowerCase();
  if (!key || lower.startsWith("your_") || lower.includes("replace_with") || lower === "changeme") {
    return "";
  }
  return key;
}

function redactKey(msg: string, key?: string): string {
  let out = String(msg || "");
  if (key) out = out.split(key).join("[REDACTED]");
  return out.replace(/key=[^&\s]+/gi, "key=[REDACTED]");
}

/**
 * Strict mapping from Google address_components / addressComponents to StructuredAddress:
 * - street_number -> houseNumber
 * - route -> street
 * - subpremise -> apartment
 * - premise -> buildingName
 * - establishment -> establishment
 * - sublocality -> locality
 * - neighborhood -> neighborhood
 * - locality -> city
 * - administrative_area_level_2 -> district
 * - administrative_area_level_1 -> state
 * - postal_code -> pincode
 * - country -> country
 */
export function mapGoogleComponentsToStructuredAddress(
  rawComponents: any[] = [],
  formattedAddress?: string
): StructuredAddress {
  let houseNumber: string | undefined;
  let street: string | undefined;
  let apartment: string | undefined;
  let buildingName: string | undefined;
  let establishment: string | undefined;
  let sublocality3: string | undefined;
  let sublocality2: string | undefined;
  let sublocality1: string | undefined;
  let sublocalityGeneric: string | undefined;
  let neighborhood: string | undefined;
  let city: string | undefined;
  let adminArea2: string | undefined;
  let adminArea3: string | undefined;
  let state: string | undefined;
  let pincode: string | undefined;
  let country: string | undefined;

  for (const comp of rawComponents || []) {
    const types: string[] = Array.isArray(comp?.types) ? comp.types : [];
    const name: string = String(comp?.longText ?? comp?.long_name ?? "").trim();
    if (!name) continue;

    if (types.includes("street_number") && !houseNumber) houseNumber = name;
    if (types.includes("route") && !street) street = name;
    if (types.includes("subpremise") && !apartment) apartment = name;
    if (types.includes("premise") && !buildingName) buildingName = name;
    if (types.includes("establishment") && !establishment) establishment = name;
    if (types.includes("sublocality_level_3") && !sublocality3) sublocality3 = name;
    if (types.includes("sublocality_level_2") && !sublocality2) sublocality2 = name;
    if (types.includes("sublocality_level_1") && !sublocality1) sublocality1 = name;
    if (types.includes("sublocality") && !sublocalityGeneric) sublocalityGeneric = name;
    if (types.includes("neighborhood") && !neighborhood) neighborhood = name;
    if (types.includes("locality") && !city) city = name;
    if (types.includes("administrative_area_level_2") && !adminArea2) adminArea2 = name;
    if (types.includes("administrative_area_level_3") && !adminArea3) adminArea3 = name;
    if (types.includes("administrative_area_level_1") && !state) state = name;
    if (types.includes("postal_code") && !pincode) pincode = name;
    if (types.includes("country") && !country) country = name;
  }

  // Strictly pick sublocality hierarchy without copying city or district into locality
  const rawLocality = sublocality2 || sublocality1 || sublocalityGeneric || sublocality3;
  const locality = rawLocality && rawLocality !== city && rawLocality !== adminArea2 ? rawLocality : undefined;

  // Handle Indian divisions cleanly without inventing
  let rawDistrict = adminArea2 || "";
  if (/\bdivision\b/i.test(rawDistrict)) {
    rawDistrict = adminArea3 && !/\btaluk\b/i.test(adminArea3)
      ? adminArea3
      : canonicalizeDistrictName(rawDistrict, city);
  } else if (rawDistrict) {
    rawDistrict = canonicalizeDistrictName(rawDistrict, city);
  }

  return {
    houseNumber: houseNumber || undefined,
    street: street || undefined, // NEVER copied from locality/neighborhood
    apartment: apartment || undefined,
    buildingName: buildingName || undefined,
    establishment: establishment || undefined,
    locality: locality || undefined,
    neighborhood: neighborhood || undefined,
    city: city || undefined,
    district: rawDistrict || undefined,
    state: state || undefined,
    pincode: pincode || undefined,
    country: country || undefined,
    formattedAddress: formattedAddress?.trim() || undefined,
  };
}

export interface ResolveAddressResult {
  latitude: number;
  longitude: number;
  placeId: string | null;
  addressResolutionStatus: AddressResolutionStatus;
  geocodeStatus: string;
  address: StructuredAddress | null;
  error?: string;
}

export interface PlaceSuggestion {
  placeId: string;
  formattedAddress: string;
  mainText: string;
  secondaryText: string;
  types: string[];
}

export interface PlaceDetailsOutput {
  placeId: string;
  displayName?: string;
  formattedAddress: string;
  latitude: number;
  longitude: number;
  address: StructuredAddress;
  types: string[];
}

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}
const reverseCache = new Map<string, CacheEntry<ResolveAddressResult>>();
const CACHE_TTL_MS = 5 * 60_000;

export class AddressResolutionEngine {
  /**
   * Reverse geocodes exact coordinates (or resolves a placeId) WITHOUT modifying coordinates.
   */
  static async resolve(input: {
    latitude?: unknown;
    longitude?: unknown;
    placeId?: string | null;
    bypassCache?: boolean;
  }): Promise<ResolveAddressResult> {
    const cleanPlaceId = typeof input.placeId === "string" && input.placeId.trim() ? input.placeId.trim() : null;
    const coordCheck = isExactValidCoordinatePair(input.latitude, input.longitude);

    // If placeId was passed without coordinates, fetch Place Details to obtain its coordinates
    if (!coordCheck.valid && cleanPlaceId) {
      const details = await this.getPlaceDetails(cleanPlaceId);
      if (!details.place) {
        throw new Error(details.error || "PLACE_DETAILS_FAILED");
      }
      return {
        latitude: details.place.latitude,
        longitude: details.place.longitude,
        placeId: details.place.placeId,
        addressResolutionStatus:
          details.place.address.street || details.place.address.locality || details.place.address.city
            ? "RESOLVED"
            : "PARTIAL",
        geocodeStatus: "OK",
        address: details.place.address,
      };
    }

    if (!coordCheck.valid) {
      throw new Error(`INVALID_COORDINATES:${coordCheck.reason}`);
    }

    const { latitude, longitude } = coordCheck;

    const apiKey = getServerGoogleKey();
    if (!apiKey) {
      return {
        latitude,
        longitude,
        placeId: cleanPlaceId,
        addressResolutionStatus: "FAILED",
        geocodeStatus: "KEY_MISSING",
        address: null,
        error: "GOOGLE_MAPS_SERVER_API_KEY is not configured.",
      };
    }

    // Exact coordinate cache key (no rounding!)
    const cacheKey = `${latitude},${longitude}`;
    if (!input.bypassCache) {
      const cached = reverseCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.value, latitude, longitude };
      }
    }

    try {
      const response = await axios.get("https://maps.googleapis.com/maps/api/geocode/json", {
        timeout: 5000,
        params: {
          latlng: `${latitude},${longitude}`,
          language: "en",
          key: apiKey,
        },
      });

      const data = response.data || {};
      if (data.status !== "OK" || !Array.isArray(data.results) || data.results.length === 0) {
        return {
          latitude,
          longitude,
          placeId: cleanPlaceId,
          addressResolutionStatus: "FAILED",
          geocodeStatus: String(data.status || "ZERO_RESULTS"),
          address: null,
          error: data.error_message ? redactKey(data.error_message, apiKey) : "No address found for coordinates.",
        };
      }

      // Score candidates by precision and proximity to the exact input coordinate
      const ranked = data.results
        .map((r: any, idx: number) => {
          let score = 0;
          const locType = r.geometry?.location_type || "APPROXIMATE";
          if (locType === "ROOFTOP") score += 40;
          else if (locType === "RANGE_INTERPOLATED") score += 30;
          else if (locType === "GEOMETRIC_CENTER") score += 15;
          else score += 5;

          const types: string[] = Array.isArray(r.types) ? r.types : [];
          if (types.includes("street_address")) score += 35;
          if (types.includes("premise") || types.includes("subpremise")) score += 25;
          if (types.includes("route")) score += 25;
          if (types.includes("neighborhood") || types.includes("sublocality_level_2")) score += 15;
          if (types.includes("plus_code")) score -= 50;

          const cLat = r.geometry?.location?.lat;
          const cLng = r.geometry?.location?.lng;
          const dist =
            typeof cLat === "number" && typeof cLng === "number"
              ? haversineDistanceMeters(latitude, longitude, cLat, cLng)
              : 9999;
          if (dist <= 30) score += 30;
          else if (dist <= 100) score += 15;
          else if (dist > 2000) score -= 25;

          return { r, idx, score, dist };
        })
        .sort((a: any, b: any) => b.score - a.score || a.dist - b.dist);

      const best = ranked[0].r;
      const address = mapGoogleComponentsToStructuredAddress(best.address_components || [], best.formatted_address);

      // Enrich missing district/state/city/pincode from secondary geocode results ONLY if missing on best candidate
      for (const item of ranked.slice(1)) {
        const secondary = mapGoogleComponentsToStructuredAddress(item.r.address_components || []);
        if (!address.district && secondary.district) address.district = secondary.district;
        if (!address.state && secondary.state) address.state = secondary.state;
        if (!address.city && secondary.city) address.city = secondary.city;
        if (!address.pincode && secondary.pincode) address.pincode = secondary.pincode;
        if (!address.country && secondary.country) address.country = secondary.country;
        if (!address.locality && secondary.locality) address.locality = secondary.locality;
        if (!address.neighborhood && secondary.neighborhood) address.neighborhood = secondary.neighborhood;
      }

      const hasCore = Boolean(address.state || address.district || address.city || address.locality);
      const hasFull = Boolean(address.street && (address.locality || address.city));
      const resolutionStatus: AddressResolutionStatus = hasFull ? "RESOLVED" : hasCore ? "PARTIAL" : "FAILED";

      const result: ResolveAddressResult = {
        latitude,   // Exact input coordinate preserved!
        longitude,  // Exact input coordinate preserved!
        placeId: cleanPlaceId || (best.place_id ? String(best.place_id) : null),
        addressResolutionStatus: resolutionStatus,
        geocodeStatus: "OK",
        address,
      };

      if (reverseCache.size >= 400) {
        const firstKey = reverseCache.keys().next().value;
        if (firstKey) reverseCache.delete(firstKey);
      }
      reverseCache.set(cacheKey, { value: result, expiresAt: Date.now() + CACHE_TTL_MS });

      return result;
    } catch (err: any) {
      const msg = redactKey(err?.response?.data?.error_message || err?.message || "Reverse geocode failed", apiKey);
      logger.warn(`[AddressResolutionEngine] Reverse geocode failed: ${msg}`);
      return {
        latitude,
        longitude,
        placeId: cleanPlaceId,
        addressResolutionStatus: "FAILED",
        geocodeStatus: err?.response?.status === 429 ? "QUOTA_EXCEEDED" : "ERROR",
        address: null,
        error: msg,
      };
    }
  }

  static async searchPlaces(input: {
    query: string;
    cityHint?: string;
    sessionToken?: string;
    latitude?: number;
    longitude?: number;
  }): Promise<{ suggestions: PlaceSuggestion[]; error?: string }> {
    const query = input.query.trim();
    if (query.length < 2) return { suggestions: [] };

    const apiKey = getServerGoogleKey();
    if (!apiKey) {
      return { suggestions: [], error: "GOOGLE_MAPS_KEY_MISSING" };
    }

    try {
      const body: Record<string, any> = {
        input: input.cityHint?.trim() && !query.toLowerCase().includes(input.cityHint.trim().toLowerCase())
          ? `${query}, ${input.cityHint.trim()}`
          : query,
        includedRegionCodes: ["in"],
        languageCode: "en",
      };
      if (input.sessionToken) body.sessionToken = input.sessionToken;
      if (
        typeof input.latitude === "number" &&
        typeof input.longitude === "number" &&
        Number.isFinite(input.latitude) &&
        Number.isFinite(input.longitude)
      ) {
        body.locationBias = {
          circle: {
            center: { latitude: input.latitude, longitude: input.longitude },
            radius: 25_000,
          },
        };
      }

      const response = await axios.post("https://places.googleapis.com/v1/places:autocomplete", body, {
        timeout: 4500,
        headers: {
          "Content-Type": "application/json",
          "X-Goog-Api-Key": apiKey,
          "X-Goog-FieldMask":
            "suggestions.placePrediction.placeId,suggestions.placePrediction.text,suggestions.placePrediction.structuredFormat,suggestions.placePrediction.types",
        },
      });

      const raw = Array.isArray(response.data?.suggestions) ? response.data.suggestions : [];
      const suggestions: PlaceSuggestion[] = raw
        .filter((s: any) => s?.placePrediction?.placeId)
        .slice(0, 8)
        .map((s: any) => {
          const p = s.placePrediction;
          const mainText = p.structuredFormat?.mainText?.text || p.text?.text || "";
          const secondaryText = p.structuredFormat?.secondaryText?.text || "";
          return {
            placeId: String(p.placeId),
            formattedAddress: p.text?.text || [mainText, secondaryText].filter(Boolean).join(", "),
            mainText,
            secondaryText,
            types: Array.isArray(p.types) ? p.types : [],
          };
        });

      return { suggestions };
    } catch (err: any) {
      const status = err?.response?.status;
      logger.warn(`[AddressResolutionEngine] Places search failed (${status || "ERR"}): ${redactKey(err?.message, apiKey)}`);
      return {
        suggestions: [],
        error: status === 429 ? "QUOTA_EXCEEDED" : "PLACES_SEARCH_FAILED",
      };
    }
  }

  static async getPlaceDetails(
    placeId: string,
    sessionToken?: string
  ): Promise<{ place: PlaceDetailsOutput | null; error?: string }> {
    const cleanId = placeId.trim().replace(/^places\//, "");
    if (!cleanId) return { place: null, error: "INVALID_PLACE_ID" };

    const apiKey = getServerGoogleKey();
    if (!apiKey) return { place: null, error: "GOOGLE_MAPS_KEY_MISSING" };

    try {
      const response = await axios.get(`https://places.googleapis.com/v1/places/${encodeURIComponent(cleanId)}`, {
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

      const types: string[] = Array.isArray(data?.types) ? data.types : [];
      const address = mapGoogleComponentsToStructuredAddress(data?.addressComponents || [], data?.formattedAddress);

      return {
        place: {
          placeId: String(data.id || cleanId),
          displayName: data?.displayName?.text || undefined,
          formattedAddress: data?.formattedAddress || "",
          latitude: lat,   // Unrounded exact Places coordinate!
          longitude: lng,  // Unrounded exact Places coordinate!
          address,
          types,
        },
      };
    } catch (err: any) {
      const status = err?.response?.status;
      logger.warn(`[AddressResolutionEngine] Place Details failed (${status || "ERR"}): ${redactKey(err?.message, apiKey)}`);
      return {
        place: null,
        error: status === 429 ? "QUOTA_EXCEEDED" : "PLACE_DETAILS_FAILED",
      };
    }
  }

  static clearCacheForTest(): void {
    reverseCache.clear();
  }
}
