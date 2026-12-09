import {
  AddressResolutionEngine,
  canonicalizeDistrictName,
} from "../../location-platform/address/AddressResolutionEngine.js";
import type {
  AddressSearchResult,
  GeocodeLocationResult,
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

    const resolved = await AddressResolutionEngine.resolve({
      latitude: input.latitude,
      longitude: input.longitude,
    });
    const addr = resolved.address;

    return {
      doorNo: addr?.houseNumber,
      buildingName: addr?.buildingName,
      street: addr?.street || "",
      area: addr?.locality || addr?.neighborhood || "",
      sublocality: addr?.locality || "",
      locality: addr?.locality || addr?.city || "",
      neighbourhood: addr?.neighborhood || addr?.locality || "",
      city: addr?.city || "",
      district: addr?.district || "",
      state: addr?.state || "",
      postalCode: addr?.pincode || "",
      country: addr?.country || "",
      formattedAddress: addr?.formattedAddress || "",
      placeId: resolved.placeId || "",
      latitude: input.latitude,
      longitude: input.longitude,
      hasMissingDoorNo: !addr?.houseNumber,
      geocodeStatus: resolved.geocodeStatus as GeocodeLocationResult["geocodeStatus"],
      geocodeError: resolved.error,
      requestId,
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
    const { suggestions } = await AddressResolutionEngine.searchPlaces({
      query,
      cityHint: options?.cityHint,
      sessionToken: options?.sessionToken,
      latitude: options?.latitude,
      longitude: options?.longitude,
    });
    return suggestions.map((s) => ({
      placeId: s.placeId,
      formattedAddress: s.formattedAddress,
      mainText: s.mainText,
      secondaryText: s.secondaryText,
      isGooglePlace: true,
      types: s.types,
      city: "",
      district: "",
      state: "",
      country: "",
      hasMissingDoorNo: true,
    }));
  }

  static async getPlaceDetails(placeId: string, sessionToken?: string) {
    const { place, error } = await AddressResolutionEngine.getPlaceDetails(placeId, sessionToken);
    if (!place) return { place: null, error };
    const canonicalDistrict = place.address.district
      ? canonicalizeDistrictName(place.address.district, place.address.city)
      : "";
    return {
      place: {
        placeId: place.placeId,
        formattedAddress: place.formattedAddress,
        latitude: place.latitude,
        longitude: place.longitude,
        road: place.address.street,
        area: place.address.locality,
        sublocality: place.address.locality,
        neighborhood: place.address.neighborhood,
        neighbourhood: place.address.neighborhood || place.address.locality,
        locality: place.address.locality,
        district: canonicalDistrict,
        city: place.address.city,
        state: place.address.state,
        pincode: place.address.pincode,
        country: place.address.country,
        types: place.types,
      },
      error: undefined,
    };
  }
}
