/**
 * AtlasBasket Ground-Up Location Platform — Canonical Data Contracts
 *
 * CORE INVARIANT:
 * The user's actual coordinates are the source of truth.
 * Neither acquisition, address resolution, serviceability evaluation, nor routing
 * may ever modify, round, snap, or substitute the selected coordinates.
 */

export type CanonicalLocationSource =
  | "DEVICE_GPS"
  | "MAP_PIN"
  | "PLACE_SEARCH"
  | "SAVED_ADDRESS"
  | "MANUAL_SELECTION";

export type CanonicalServiceabilityStatus =
  | "AVAILABLE"
  | "DISABLED"
  | "UNCONFIGURED"
  | "LOCATION_REQUIRED"
  | "LOCATION_UNAVAILABLE"
  | "LOCATION_VERIFICATION_REQUIRED"
  | "ADDRESS_RESOLUTION_FAILED"
  | "SERVICEABILITY_CHECK_FAILED";

export type AccuracyTier = "EXCELLENT" | "ACCEPTABLE" | "POOR" | "UNAVAILABLE";

export type AddressResolutionStatus = "RESOLVED" | "PARTIAL" | "FAILED" | "NOT_ATTEMPTED";

export type PlatformType = "WEB" | "ANDROID" | "IOS" | "SERVER" | "UNKNOWN";

export type UserRoleType = "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";

export interface AccuracyPolicy {
  excellentMaxMeters: number;
  acceptableMaxMeters: number;
  hardMaxAccuracyMeters: number;
  maxGpsAgeMs: number;
  allowBoundaryPoints: boolean;
  pincodeFallbackEnabled: boolean;
}

export const DEFAULT_ACCURACY_POLICY: AccuracyPolicy = {
  excellentMaxMeters: 20,
  acceptableMaxMeters: 50,
  hardMaxAccuracyMeters: 250,
  maxGpsAgeMs: 60_000,
  allowBoundaryPoints: true,
  pincodeFallbackEnabled: false,
};

/**
 * Strict Google Geocoding / Places component mapping.
 * Missing components MUST remain null/undefined and are NEVER fabricated.
 */
export interface StructuredAddress {
  houseNumber?: string;     // street_number
  street?: string;          // route
  apartment?: string;       // subpremise
  buildingName?: string;    // premise
  establishment?: string;   // establishment
  locality?: string;        // sublocality
  neighborhood?: string;    // neighborhood
  city?: string;            // locality
  district?: string;        // administrative_area_level_2 (canonicalized district)
  state?: string;           // administrative_area_level_1
  pincode?: string;         // postal_code
  country?: string;         // country
  landmark?: string;        // optional user-editable landmark
  formattedAddress?: string;
}

export interface LocationSelectionMetadata {
  originalLatitude: number | null;
  originalLongitude: number | null;
  selectedLatitude: number | null;
  selectedLongitude: number | null;
  accuracyMeters: number | null;
  accuracyTier: AccuracyTier;
  capturedAt: string | null;
  locationSource: CanonicalLocationSource;
  placeId: string | null;
  addressResolutionStatus: AddressResolutionStatus;
  selectedAddress: StructuredAddress | null;
  serviceabilityStatus: CanonicalServiceabilityStatus;
}

export interface MatchedServiceAreaInfo {
  id: string;
  name: string;
  geometryId?: string | null;
  districtId: string;
  districtName: string;
  stateName: string;
  townId?: string | null;
  townName?: string | null;
  localityId?: string | null;
  localityName?: string | null;
  priority: number;
  isActive: boolean;
  deliveryEligible: boolean;
  effectiveActive: boolean;
  boundaryPolicy: "ST_COVERS" | "ST_CONTAINS";
  distanceToEdgeMeters: number | null;
}

export interface HierarchyEvaluationResult {
  state: { id?: string; name?: string; isActive: boolean | null };
  district: {
    id?: string;
    name?: string;
    isActive: boolean | null;
    maintenanceMode?: boolean;
    launchStatus?: string;
    isCustomerEnabled?: boolean;
    isSellerEnabled?: boolean;
    isDeliveryEnabled?: boolean;
  };
  town: { id?: string; name?: string; isActive: boolean | null; launchStatus?: string };
  subdivision?: { id?: string; name?: string; isActive: boolean | null };
  locality: { id?: string; name?: string; isActive: boolean | null };
  serviceArea: { id?: string; name?: string; isActive: boolean | null; deliveryEligible?: boolean | null };
}

export interface ServiceabilityResponse {
  success: boolean;
  serviceable: boolean;
  status: CanonicalServiceabilityStatus;
  reason: string;
  message: string;
  requestId: string;
  location: {
    originalLatitude: number | null;
    originalLongitude: number | null;
    selectedLatitude: number | null;
    selectedLongitude: number | null;
    latitude: number | null;
    longitude: number | null;
    accuracyMeters: number | null;
    accuracyTier: AccuracyTier;
    capturedAt: string | null;
    source: CanonicalLocationSource;
    placeId: string | null;
  };
  address: StructuredAddress | null;
  addressResolutionStatus: AddressResolutionStatus;
  matchedArea: MatchedServiceAreaInfo | null;
  matchedGeographicLocality?: {
    id: string;
    name: string;
    subdivisionName?: string | null;
    townName?: string | null;
    postalCodes?: string[];
    verificationStatus?: string;
    isVerified?: boolean;
    hasPolygon: boolean;
    coverageMessage?: string;
  } | null;
  overlappingAreas: MatchedServiceAreaInfo[];
  hierarchy: HierarchyEvaluationResult;
  configVersion: number;
  capabilities: {
    allowCustomerBrowsing: boolean;
    allowCustomerOrdering: boolean;
    allowSellerRegistration: boolean;
    allowShopCreation: boolean;
    deliveryEnabled: boolean;
  };
  boundaryDistanceMeters: number | null;
  uncertaintyRadiusMeters?: number | null;
  overlapConflict?: boolean;
  overlapDiagnostic?: string | null;
  pincodeFallbackUsed?: boolean;
  unknownRequestRecorded?: boolean;
  unknownRequestId?: string | null;
}

/**
 * Validates exact coordinates without rounding, altering, or substituting them.
 * Rejects (0, 0), NaN, Infinity, non-numeric, and out-of-range values.
 */
export function isExactValidCoordinatePair(
  lat: unknown,
  lng: unknown
): { valid: true; latitude: number; longitude: number } | { valid: false; reason: string } {
  if (lat === undefined || lat === null || lng === undefined || lng === null) {
    return { valid: false, reason: "MISSING_COORDINATES" };
  }
  if (typeof lat === "string" && lat.trim() === "") {
    return { valid: false, reason: "EMPTY_LATITUDE" };
  }
  if (typeof lng === "string" && lng.trim() === "") {
    return { valid: false, reason: "EMPTY_LONGITUDE" };
  }
  const nLat = typeof lat === "number" ? lat : Number(lat);
  const nLng = typeof lng === "number" ? lng : Number(lng);
  if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) {
    return { valid: false, reason: "NON_NUMERIC_COORDINATES" };
  }
  if (nLat < -90 || nLat > 90) {
    return { valid: false, reason: "LATITUDE_OUT_OF_RANGE" };
  }
  if (nLng < -180 || nLng > 180) {
    return { valid: false, reason: "LONGITUDE_OUT_OF_RANGE" };
  }
  if (nLat === 0 && nLng === 0) {
    return { valid: false, reason: "NULL_ISLAND_REJECTED" };
  }
  return { valid: true, latitude: nLat, longitude: nLng };
}

export function normalizeLocationSource(raw?: string | null): CanonicalLocationSource {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "DEVICE_GPS" || s === "GPS_DETECTED" || s === "GPS_APPROXIMATE" || s === "GPS") {
    return "DEVICE_GPS";
  }
  if (s === "MAP_PIN" || s === "MAP_PIN_SELECTED" || s === "MANUAL_PIN") {
    return "MAP_PIN";
  }
  if (s === "PLACE_SEARCH" || s === "GOOGLE_PLACES" || s === "ADDRESS_SEARCHED") {
    return "PLACE_SEARCH";
  }
  if (s === "SAVED_ADDRESS") {
    return "SAVED_ADDRESS";
  }
  if (s === "MANUAL_SELECTION" || s === "MANUALLY_ENTERED" || s === "MANUAL_ENTRY" || s === "MANUAL") {
    return "MANUAL_SELECTION";
  }
  return "MANUAL_SELECTION";
}

export function classifyAccuracyTier(
  accuracyMeters: number | null | undefined,
  policy: AccuracyPolicy = DEFAULT_ACCURACY_POLICY
): AccuracyTier {
  if (accuracyMeters === null || accuracyMeters === undefined || !Number.isFinite(accuracyMeters) || accuracyMeters < 0) {
    return "UNAVAILABLE";
  }
  if (accuracyMeters <= policy.excellentMaxMeters) return "EXCELLENT";
  if (accuracyMeters <= policy.acceptableMaxMeters) return "ACCEPTABLE";
  return "POOR";
}
