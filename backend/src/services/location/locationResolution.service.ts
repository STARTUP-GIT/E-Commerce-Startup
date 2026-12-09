import { GoogleMapsService } from "../../modules/delivery/services/googleMaps.service.js";
import {
  ServiceabilityService,
  normalizeDistrictName,
  type AddressSearchResult,
  type GeocodeLocationResult,
} from "./serviceability.service.js";
import { generateLocationRequestId, normalizeAcquisitionMethod } from "./locationDiagnostics.service.js";

export type LocationConfidence = "HIGH" | "GOOD" | "APPROXIMATE" | "LOW" | "MANUAL";

export interface ResolveCoordinatesInput {
  latitude: number;
  longitude: number;
  accuracyMeters?: number | null;
  source?: string;
  timestamp?: string | number;
}

export interface UnifiedResolvedLocation extends GeocodeLocationResult {
  requestId: string;
  neighbourhood?: string;
  accuracyMeters: number | null;
  confidence: LocationConfidence;
  locationSource: string;
  timestamp: string;
}

export function computeLocationConfidence(
  accuracyMeters?: number | null,
  locationSource?: string | null
): LocationConfidence {
  const src = String(locationSource || "").toUpperCase();
  if (src === "MAP_PIN_SELECTED" || src === "MANUALLY_ENTERED" || src === "GOOGLE_PLACES" || src === "ADDRESS_SEARCHED") {
    return "MANUAL";
  }
  if (typeof accuracyMeters === "number" && Number.isFinite(accuracyMeters)) {
    if (accuracyMeters <= 10) return "HIGH";
    if (accuracyMeters <= 30) return "GOOD";
    if (accuracyMeters <= 150) return "APPROXIMATE";
    return "LOW";
  }
  return "APPROXIMATE";
}

export class LocationResolutionService {
  static async resolveCoordinates(input: ResolveCoordinatesInput): Promise<UnifiedResolvedLocation> {
    const requestId = generateLocationRequestId();
    const accuracyMeters =
      typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters)
        ? Math.round(input.accuracyMeters)
        : null;
    const rawSource = input.source || (accuracyMeters !== null && accuracyMeters <= 25 ? "GPS_DETECTED" : "REVERSE_GEOCODED");
    const locationSource = normalizeAcquisitionMethod(rawSource);
    const confidence = computeLocationConfidence(accuracyMeters, locationSource);
    const timestamp =
      typeof input.timestamp === "number"
        ? new Date(input.timestamp).toISOString()
        : typeof input.timestamp === "string" && input.timestamp
        ? input.timestamp
        : new Date().toISOString();

    const base = await ServiceabilityService.resolveCoordinates(input.latitude, input.longitude);

    return {
      ...base,
      requestId,
      neighbourhood: base.neighbourhood || base.area,
      accuracyMeters,
      confidence,
      locationSource,
      timestamp,
    };
  }

  static async searchPlaces(
    query: string,
    options?: { cityHint?: string; sessionToken?: string; latitude?: number; longitude?: number }
  ): Promise<AddressSearchResult[]> {
    return ServiceabilityService.searchAddress(query, options?.cityHint, {
      sessionToken: options?.sessionToken,
      latitude: options?.latitude,
      longitude: options?.longitude,
    });
  }

  static async getPlaceDetails(placeId: string, sessionToken?: string) {
    const { place, error } = await GoogleMapsService.getPlaceDetails(placeId, sessionToken);
    if (!place) return { place: null, error };
    const canonicalDistrict = place.district ? normalizeDistrictName(place.district, place.city) : "";
    return {
      place: {
        ...place,
        neighbourhood: place.neighborhood || place.area,
        district: canonicalDistrict,
        city: place.city || "",
      },
      error: undefined,
    };
  }
}
