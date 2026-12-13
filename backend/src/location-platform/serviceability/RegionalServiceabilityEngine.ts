import { prisma } from "../../config/prisma.js";
import { cacheStore } from "../../services/cache/cache.service.js";
import { isRedisReady } from "../../config/redis.js";
import { LocationRequestService } from "../../services/location/locationRequest.service.js";
import {
  classifyAccuracyTier,
  DEFAULT_ACCURACY_POLICY,
  isExactValidCoordinatePair,
  normalizeLocationSource,
  type AccuracyPolicy,
  type AddressResolutionStatus,
  type CanonicalLocationSource,
  type CanonicalServiceabilityStatus,
  type HierarchyEvaluationResult,
  type MatchedServiceAreaInfo,
  type PlatformType,
  type ServiceabilityResponse,
  type StructuredAddress,
  type UserRoleType,
} from "../contracts.js";
import {
  AddressResolutionEngine,
  canonicalizeDistrictName,
} from "../address/AddressResolutionEngine.js";
import { ConfigurationVersionService } from "../config/ConfigurationVersionService.js";
import { LocationConfigService } from "../../services/location/locationConfig.service.js";
import { generateRequestId, LocationDiagnosticsEngine } from "../diagnostics/LocationDiagnosticsEngine.js";
import {
  evaluateGeoJsonCoversPoint,
  normalizePolygonInput,
  queryPostGisCoveringGeometryIds,
} from "../spatial/SpatialGeometryEngine.js";

export interface ServiceabilityCheckInput {
  latitude?: unknown;
  longitude?: unknown;
  originalLatitude?: unknown;
  originalLongitude?: unknown;
  accuracyMeters?: number | null;
  capturedAt?: string | number | null;
  source?: string | null; // CanonicalLocationSource or legacy alias
  locationSource?: string | null;
  appSource?: string | null;
  platform?: PlatformType | string | null;
  userRole?: UserRoleType | string | null;
  role?: UserRoleType | string | null;
  placeId?: string | null;
  address?: StructuredAddress | string | null;
  stateId?: string;
  districtId?: string;
  townId?: string;
  localityId?: string;
  serviceAreaId?: string;
  state?: string;
  district?: string;
  city?: string;
  town?: string;
  locality?: string;
  pincode?: string;
  postalCode?: string;
  recordUnknown?: boolean;
  customerId?: string;
  sellerId?: string;
  bypassCache?: boolean;
}

interface CandidateAreaMatch {
  area: any;
  geometryId: string | null;
  priority: number;
  areaSqMeters: number;
  distanceToEdgeMeters: number | null;
  effectiveActive: boolean;
  blockedReason: string | null;
  blockedStatus: CanonicalServiceabilityStatus;
  hierarchy: HierarchyEvaluationResult;
}

function emptyHierarchy(): HierarchyEvaluationResult {
  return {
    state: { isActive: null },
    district: { isActive: null },
    town: { isActive: null },
    locality: { isActive: null },
    serviceArea: { isActive: null },
  };
}

function defaultCapabilities(active = false) {
  return {
    allowCustomerBrowsing: active,
    allowCustomerOrdering: active,
    allowSellerRegistration: active,
    allowShopCreation: active,
    deliveryEnabled: active,
  };
}

function evaluateAreaHierarchy(
  area: any,
  geometryActive: boolean,
  stateRecord: { id?: string; name?: string; isActive: boolean } | null,
  role: UserRoleType
): {
  effectiveActive: boolean;
  blockedReason: string | null;
  blockedStatus: CanonicalServiceabilityStatus;
  hierarchy: HierarchyEvaluationResult;
} {
  const district = area.district || null;
  const town = area.cityTown || null;
  const locality = area.locality || null;
  const subdivision = area.subdivision || town?.subdivision || locality?.subdivision || null;

  const stateActive = stateRecord ? Boolean(stateRecord.isActive) : true;
  const districtActive = district ? Boolean(district.isActive) : false;
  const subdivisionActive = subdivision ? Boolean(subdivision.isActive) : null;
  const townActive = town ? Boolean(town.isActive) : null;
  const localityActive = locality ? Boolean(locality.isActive) : null;
  const areaActive = Boolean(area.isActive) && geometryActive;

  const hierarchy: HierarchyEvaluationResult = {
    state: { id: stateRecord?.id, name: stateRecord?.name || district?.state, isActive: stateRecord ? stateActive : null },
    district: {
      id: district?.id,
      name: district?.displayName || district?.name,
      isActive: district ? districtActive : null,
      maintenanceMode: district?.maintenanceMode,
      launchStatus: district?.launchStatus,
      isCustomerEnabled: district?.isCustomerEnabled,
      isSellerEnabled: district?.isSellerEnabled,
      isDeliveryEnabled: district?.isDeliveryEnabled,
    },
    subdivision: {
      id: subdivision?.id,
      name: subdivision?.displayName || subdivision?.name,
      isActive: subdivisionActive,
    },
    town: {
      id: town?.id,
      name: town?.displayName || town?.name,
      isActive: townActive,
      launchStatus: town?.launchStatus,
    },
    locality: {
      id: locality?.id,
      name: locality?.displayName || locality?.name,
      isActive: localityActive,
    },
    serviceArea: {
      id: area.id,
      name: area.name,
      isActive: areaActive,
      deliveryEligible: Boolean(area.deliveryEligible),
    },
  };

  if (stateRecord && !stateActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_STATE", blockedStatus: "DISABLED", hierarchy };
  }
  if (!district || !districtActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_DISTRICT", blockedStatus: "DISABLED", hierarchy };
  }
  if (district.maintenanceMode || district.launchStatus === "MAINTENANCE") {
    return { effectiveActive: false, blockedReason: "DISTRICT_MAINTENANCE", blockedStatus: "DISABLED", hierarchy };
  }
  if (district.launchStatus === "COMING_SOON" || district.launchStatus === "PLANNED") {
    return { effectiveActive: false, blockedReason: "DISTRICT_COMING_SOON", blockedStatus: "DISABLED", hierarchy };
  }
  if (role === "SELLER" && (!district.isSellerEnabled || !district.allowSellerRegistration)) {
    return { effectiveActive: false, blockedReason: "SELLER_DISABLED_BY_DISTRICT", blockedStatus: "DISABLED", hierarchy };
  }
  if (role === "DELIVERY" && !district.isDeliveryEnabled) {
    return { effectiveActive: false, blockedReason: "DELIVERY_DISABLED_BY_DISTRICT", blockedStatus: "DISABLED", hierarchy };
  }
  if (role === "CUSTOMER" && !district.isCustomerEnabled) {
    return { effectiveActive: false, blockedReason: "CUSTOMER_DISABLED_BY_DISTRICT", blockedStatus: "DISABLED", hierarchy };
  }
  if (subdivision && !subdivision.isActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_SUBDIVISION", blockedStatus: "DISABLED", hierarchy };
  }
  if (town && !town.isActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_CITY_TOWN", blockedStatus: "DISABLED", hierarchy };
  }
  if (town && town.launchStatus === "MAINTENANCE") {
    return { effectiveActive: false, blockedReason: "TOWN_MAINTENANCE", blockedStatus: "DISABLED", hierarchy };
  }
  if (town && town.launchStatus === "PLANNED") {
    return { effectiveActive: false, blockedReason: "TOWN_COMING_SOON", blockedStatus: "DISABLED", hierarchy };
  }
  if (locality && !locality.isActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_LOCALITY", blockedStatus: "DISABLED", hierarchy };
  }
  if (!area.isActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_SERVICE_AREA", blockedStatus: "DISABLED", hierarchy };
  }
  if (!geometryActive) {
    return { effectiveActive: false, blockedReason: "DISABLED_BY_POLYGON_GEOMETRY", blockedStatus: "DISABLED", hierarchy };
  }
  if (role === "DELIVERY" && !area.deliveryEligible) {
    return { effectiveActive: false, blockedReason: "DELIVERY_DISABLED_BY_SERVICE_AREA", blockedStatus: "DISABLED", hierarchy };
  }

  return { effectiveActive: true, blockedReason: null, blockedStatus: "AVAILABLE", hierarchy };
}

/**
 * Deterministic overlap resolution policy:
 * 1. Explicit Admin `priority` DESC (allows high-priority exclusion or sub-zone override)
 * 2. Smaller polygon area ASC (more specific zone beats broader zone)
 * 3. Effective availability (`effectiveActive` true before false)
 * 4. ServiceArea ID ASC (strict deterministic tie-breaker)
 */
function sortOverlappingMatches(matches: CandidateAreaMatch[]): CandidateAreaMatch[] {
  return [...matches].sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    if (Math.abs(a.areaSqMeters - b.areaSqMeters) > 1) return a.areaSqMeters - b.areaSqMeters;
    if (a.effectiveActive !== b.effectiveActive) return a.effectiveActive ? -1 : 1;
    return String(a.area.id).localeCompare(String(b.area.id));
  });
}

function toMatchedInfo(m: CandidateAreaMatch, allowBoundaryPoints = true): MatchedServiceAreaInfo {
  const d = m.area.district;
  const t = m.area.cityTown;
  const l = m.area.locality;
  return {
    id: m.area.id,
    name: m.area.name,
    geometryId: m.geometryId,
    districtId: d?.id || m.area.districtId,
    districtName: d?.displayName || d?.name || "",
    stateName: d?.state || "",
    townId: t?.id || m.area.cityTownId || null,
    townName: t ? t.displayName || t.name : null,
    localityId: l?.id || m.area.localityId || null,
    localityName: l ? l.displayName || l.name : null,
    priority: m.priority,
    isActive: Boolean(m.area.isActive),
    deliveryEligible: Boolean(m.area.deliveryEligible),
    effectiveActive: m.effectiveActive,
    boundaryPolicy: allowBoundaryPoints ? "ST_COVERS" : "ST_CONTAINS",
    distanceToEdgeMeters: m.distanceToEdgeMeters,
  };
}

/**
 * System C — Regional Serviceability Engine
 *
 * Single authoritative source of truth for regional serviceability across Web & Mobile.
 * NEVER alters coordinates, NEVER substitutes nearby areas, NEVER falls back to Mysuru.
 */
export class RegionalServiceabilityEngine {
  static async check(input: ServiceabilityCheckInput): Promise<ServiceabilityResponse> {
    const requestId = generateRequestId();
    const role = String(input.userRole || input.role || "CUSTOMER").toUpperCase() as UserRoleType;
    const locationSource: CanonicalLocationSource = normalizeLocationSource(
      input.source && ["DEVICE_GPS", "MAP_PIN", "PLACE_SEARCH", "SAVED_ADDRESS", "MANUAL_SELECTION"].includes(String(input.source).toUpperCase())
        ? input.source
        : input.locationSource || input.source
    );
    const platform = String(input.platform || "UNKNOWN").toUpperCase();
    const appSource = String(input.appSource || `${role}_${platform}`);
    const configVersion = await LocationConfigService.getVersion();
    const policy: AccuracyPolicy = await ConfigurationVersionService.getPolicy().catch(() => DEFAULT_ACCURACY_POLICY);

    const accuracyMeters =
      typeof input.accuracyMeters === "number" && Number.isFinite(input.accuracyMeters) && input.accuracyMeters >= 0
        ? Math.round(input.accuracyMeters)
        : null;
    const accuracyTier = classifyAccuracyTier(accuracyMeters, policy);
    const capturedAt =
      typeof input.capturedAt === "number"
        ? new Date(input.capturedAt).toISOString()
        : typeof input.capturedAt === "string" && input.capturedAt.trim()
        ? input.capturedAt
        : null;
    const placeId = typeof input.placeId === "string" && input.placeId.trim() ? input.placeId.trim() : null;

    const rawLatProvided = input.latitude !== undefined && input.latitude !== null && String(input.latitude).trim() !== "";
    const rawLngProvided = input.longitude !== undefined && input.longitude !== null && String(input.longitude).trim() !== "";
    const anyCoordProvided = rawLatProvided || rawLngProvided;
    const coordCheck = isExactValidCoordinatePair(input.latitude, input.longitude);

    const origCoordCheck = isExactValidCoordinatePair(input.originalLatitude, input.originalLongitude);
    const originalLatitude = origCoordCheck.valid
      ? origCoordCheck.latitude
      : coordCheck.valid
      ? coordCheck.latitude
      : null;
    const originalLongitude = origCoordCheck.valid
      ? origCoordCheck.longitude
      : coordCheck.valid
      ? coordCheck.longitude
      : null;

    const baseLocation = {
      originalLatitude,
      originalLongitude,
      selectedLatitude: coordCheck.valid ? coordCheck.latitude : null,
      selectedLongitude: coordCheck.valid ? coordCheck.longitude : null,
      latitude: coordCheck.valid ? coordCheck.latitude : null,
      longitude: coordCheck.valid ? coordCheck.longitude : null,
      accuracyMeters,
      accuracyTier,
      capturedAt,
      source: locationSource,
      placeId,
    };

    // Initial structured address from input (never invented)
    let resolvedAddress: StructuredAddress | null =
      input.address && typeof input.address === "object"
        ? { ...input.address }
        : input.state || input.district || input.city || input.town || input.locality || input.pincode || input.postalCode
        ? {
            state: input.state?.trim() || undefined,
            district: input.district?.trim() || undefined,
            city: input.city?.trim() || input.town?.trim() || undefined,
            locality: input.locality?.trim() || undefined,
            pincode: (input.pincode || input.postalCode)?.trim() || undefined,
            formattedAddress: typeof input.address === "string" ? input.address.trim() : undefined,
          }
        : null;
    let addressResolutionStatus: AddressResolutionStatus = resolvedAddress ? "PARTIAL" : "NOT_ATTEMPTED";

    // Reject explicitly malformed / (0,0) coordinates immediately without substituting anything
    if (anyCoordProvided && !coordCheck.valid) {
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        originalLatitude,
        originalLongitude,
        accuracyMeters,
        serviceabilityStatus: "LOCATION_UNAVAILABLE",
        failureReason: coordCheck.reason,
        errorCategory: "COORDINATE_VALIDATION",
        configurationVersion: configVersion,
      });
      return {
        success: true,
        serviceable: false,
        status: "LOCATION_UNAVAILABLE",
        reason: coordCheck.reason,
        message: "Invalid GPS or map coordinates were provided. Please acquire location again or place your pin manually.",
        requestId,
        location: baseLocation,
        address: resolvedAddress,
        addressResolutionStatus,
        matchedArea: null,
        overlappingAreas: [],
        hierarchy: emptyHierarchy(),
        configVersion,
        capabilities: defaultCapabilities(false),
        boundaryDistanceMeters: null,
      };
    }

    const hasExplicitRegionIds = Boolean(input.serviceAreaId || input.localityId || input.townId || input.districtId);

    // If neither coordinates nor explicit region identifiers/placeId are provided -> LOCATION_REQUIRED
    if (!coordCheck.valid && !placeId && !hasExplicitRegionIds && !resolvedAddress?.district && !resolvedAddress?.city) {
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        serviceabilityStatus: "LOCATION_REQUIRED",
        failureReason: "LOCATION_REQUIRED",
        configurationVersion: configVersion,
      });
      return {
        success: true,
        serviceable: false,
        status: "LOCATION_REQUIRED",
        reason: "LOCATION_REQUIRED",
        message: "Please share your location, search an address, or place a pin on the map.",
        requestId,
        location: baseLocation,
        address: resolvedAddress,
        addressResolutionStatus,
        matchedArea: null,
        overlappingAreas: [],
        hierarchy: emptyHierarchy(),
        configVersion,
        capabilities: defaultCapabilities(false),
        boundaryDistanceMeters: null,
      };
    }

    // Check Redis cache keyed by exact coordinates + configVersion + role + accuracy (never by locality name!)
    const accuracyCachePart =
      locationSource === "DEVICE_GPS" && accuracyMeters !== null ? String(accuracyMeters) : accuracyTier;
    const cacheKey = coordCheck.valid
      ? `svc:check:v${configVersion}:${role}:${coordCheck.latitude}:${coordCheck.longitude}:${accuracyCachePart}:${locationSource}`
      : `svc:check:v${configVersion}:${role}:id:${input.serviceAreaId || ''}:${input.localityId || ''}:${input.townId || ''}:${input.districtId || ''}`;

    if (!input.bypassCache && isRedisReady()) {
      try {
        const cachedRaw = await cacheStore.get(cacheKey);
        if (cachedRaw) {
          const cachedParsed = JSON.parse(cachedRaw) as ServiceabilityResponse;
          if (cachedParsed && cachedParsed.configVersion === configVersion) {
            if (
              cachedParsed.status === "UNCONFIGURED" &&
              input.recordUnknown !== false &&
              role !== "ADMIN" &&
              cachedParsed.location?.selectedLatitude !== null &&
              cachedParsed.location?.selectedLongitude !== null
            ) {
              LocationRequestService.recordLocationRequest({
                requestType: role === "SELLER" ? "SELLER" : role === "DELIVERY" ? "DELIVERY" : "CUSTOMER",
                source: appSource,
                classification: "UNCONFIGURED",
                customerId: input.customerId,
                sellerId: input.sellerId,
                state: cachedParsed.address?.state || "Unknown",
                district: cachedParsed.address?.district || cachedParsed.address?.city || undefined,
                city: cachedParsed.address?.city || undefined,
                locality: cachedParsed.address?.locality || cachedParsed.address?.neighborhood || undefined,
                postalCode: cachedParsed.address?.pincode || undefined,
                placeId: placeId || undefined,
                latitude: cachedParsed.location.selectedLatitude,
                longitude: cachedParsed.location.selectedLongitude,
              }).catch(() => {});
            }
            const freshResp: ServiceabilityResponse = {
              ...cachedParsed,
              requestId,
              location: {
                ...cachedParsed.location,
                originalLatitude,
                originalLongitude,
                capturedAt: capturedAt ?? cachedParsed.location.capturedAt,
              },
            };
            await LocationDiagnosticsEngine.record({
              requestId,
              appSource,
              platform,
              acquisitionMethod: locationSource,
              originalLatitude,
              originalLongitude,
              latitude: freshResp.location.selectedLatitude,
              longitude: freshResp.location.selectedLongitude,
              accuracyMeters,
              addressResolutionStatus: freshResp.addressResolutionStatus,
              serviceabilityStatus: freshResp.status,
              matchedServiceAreaId: freshResp.matchedArea?.id || null,
              matchedServiceAreaName: freshResp.matchedArea?.name || null,
              failureReason: freshResp.serviceable ? null : freshResp.reason,
              configurationVersion: configVersion,
            });
            return freshResp;
          }
        }
      } catch {
        // Proceed with live evaluation on cache parse failure
      }
    }

    try {
      // If placeId was supplied without coordinates, resolve Place Details to get exact coordinates (never altered)
      let effectiveLat = coordCheck.valid ? coordCheck.latitude : null;
      let effectiveLng = coordCheck.valid ? coordCheck.longitude : null;
      if (effectiveLat === null && placeId) {
        const placeRes = await AddressResolutionEngine.getPlaceDetails(placeId);
        if (placeRes.place) {
          effectiveLat = placeRes.place.latitude;
          effectiveLng = placeRes.place.longitude;
          baseLocation.selectedLatitude = effectiveLat;
          baseLocation.selectedLongitude = effectiveLng;
          baseLocation.latitude = effectiveLat;
          baseLocation.longitude = effectiveLng;
          if (baseLocation.originalLatitude === null) baseLocation.originalLatitude = effectiveLat;
          if (baseLocation.originalLongitude === null) baseLocation.originalLongitude = effectiveLng;
          resolvedAddress = placeRes.place.address;
          addressResolutionStatus = "RESOLVED";
        }
      }

      // Load active states map
      let allStates: Array<{ id: string; name: string; isActive: boolean }> = [];
      try {
        allStates = await prisma.state.findMany({ select: { id: true, name: true, isActive: true } });
      } catch {
        allStates = [];
      }
      const stateMap = new Map(allStates.map((s) => [s.name.toLowerCase(), s]));

      // ───────────────────────────────────────────────────────────────────────
      // COORDINATE-BASED POLYGON SERVICEABILITY EVALUATION (PRIMARY ENGINE)
      // ───────────────────────────────────────────────────────────────────────
      if (effectiveLat !== null && effectiveLng !== null) {
        const candidateMatches: CandidateAreaMatch[] = [];
        let nearestOutsideEdgeMeters: number | null = null;
        const checkedAreaIds = new Set<string>();

        // 1A. Optional PostGIS ST_Covers / ST_Contains acceleration (when PostGIS is installed)
        const postGisIds = await queryPostGisCoveringGeometryIds(
          effectiveLat,
          effectiveLng,
          policy.allowBoundaryPoints
        );

        // 1B. Query ServiceAreaGeometry rows (bounding-box prefilter in DB, exact ST_Covers evaluation)
        const sagModel = (prisma as any).serviceAreaGeometry;
        if (sagModel && typeof sagModel.findMany === "function") {
          try {
            const whereClause: any = postGisIds
              ? { id: { in: postGisIds }, isDraft: false }
              : {
                  isDraft: false,
                  minLat: { lte: effectiveLat },
                  maxLat: { gte: effectiveLat },
                  minLng: { lte: effectiveLng },
                  maxLng: { gte: effectiveLng },
                };
            const geomRows = await sagModel.findMany({
              where: whereClause,
              include: {
                serviceArea: {
                  include: {
                    cityTown: true,
                    locality: true,
                    district: true,
                  },
                },
              },
            });

            for (const g of geomRows || []) {
              if (!g.serviceArea) continue;
              const area = g.serviceArea;
              checkedAreaIds.add(area.id);
              const evalRes = evaluateGeoJsonCoversPoint(
                effectiveLat,
                effectiveLng,
                g.geoJson,
                policy.allowBoundaryPoints
              );
              if (evalRes.covered) {
                const distObj = area.district;
                const sRec = distObj?.state ? stateMap.get(distObj.state.toLowerCase()) || null : null;
                const hierarchyEval = evaluateAreaHierarchy(area, Boolean(g.isActive), sRec, role);
                candidateMatches.push({
                  area,
                  geometryId: g.id,
                  priority: Number(g.priority ?? area.priority ?? 0),
                  areaSqMeters: Number(g.areaSqMeters ?? evalRes.areaSqMeters ?? 0),
                  distanceToEdgeMeters: evalRes.distanceToEdgeMeters,
                  ...hierarchyEval,
                });
              } else if (evalRes.distanceToEdgeMeters !== null) {
                nearestOutsideEdgeMeters =
                  nearestOutsideEdgeMeters === null
                    ? evalRes.distanceToEdgeMeters
                    : Math.min(nearestOutsideEdgeMeters, evalRes.distanceToEdgeMeters);
              }
            }
          } catch {
            // Fall through cleanly if mock Prisma doesn't expose serviceAreaGeometry
          }
        }

        // 1C. Also evaluate ServiceArea rows with polygonGeoJson / polygon boundaries (excluding CIRCLE & NONE)
        if (prisma.serviceArea && typeof prisma.serviceArea.findMany === "function") {
          try {
            const legacyPolyAreas = await prisma.serviceArea.findMany({
              where: {
                OR: [{ geometryType: "POLYGON" }, { geometryType: "MULTIPOLYGON" }, { polygonGeoJson: { not: null } }],
              } as any,
              include: {
                cityTown: true,
                locality: true,
                district: true,
              },
            });

            for (const area of legacyPolyAreas || []) {
              if (checkedAreaIds.has(area.id)) continue;
              const rawPoly = area.polygonGeoJson || (area.boundaries as any)?.geoJson || (area.boundaries as any)?.polygon;
              if (!rawPoly) continue;

              let normalized;
              try {
                normalized = normalizePolygonInput(rawPoly);
              } catch {
                continue;
              }

              const evalRes = evaluateGeoJsonCoversPoint(
                effectiveLat,
                effectiveLng,
                normalized.geoJson,
                policy.allowBoundaryPoints
              );
              if (evalRes.covered) {
                const distObj = area.district;
                const sRec = distObj?.state ? stateMap.get(distObj.state.toLowerCase()) || null : null;
                const hierarchyEval = evaluateAreaHierarchy(area, true, sRec, role);
                candidateMatches.push({
                  area,
                  geometryId: null,
                  priority: Number(area.priority || 0),
                  areaSqMeters: evalRes.areaSqMeters,
                  distanceToEdgeMeters: evalRes.distanceToEdgeMeters,
                  ...hierarchyEval,
                });
              } else if (evalRes.distanceToEdgeMeters !== null) {
                nearestOutsideEdgeMeters =
                  nearestOutsideEdgeMeters === null
                    ? evalRes.distanceToEdgeMeters
                    : Math.min(nearestOutsideEdgeMeters, evalRes.distanceToEdgeMeters);
              }
            }
          } catch {
            // Ignore in minimal mock
          }
        }

        const sortedMatches = sortOverlappingMatches(candidateMatches);
        const winner = sortedMatches[0] || null;
        const allowBoundaryPoints = policy.allowBoundaryPoints;

        // Check for equal-priority conflicting overlapping service areas
        const hasEqualPriorityConflict =
          sortedMatches.length > 1 &&
          sortedMatches[0].priority === sortedMatches[1].priority &&
          sortedMatches[0].effectiveActive !== sortedMatches[1].effectiveActive;
        const overlapDiagnostic = hasEqualPriorityConflict
          ? `Conflicting overlapping zones at equal priority (${sortedMatches[0].priority}): '${sortedMatches[0].area.name}' (${sortedMatches[0].effectiveActive ? "ENABLED" : "DISABLED"}) vs '${sortedMatches[1].area.name}' (${sortedMatches[1].effectiveActive ? "ENABLED" : "DISABLED"}). Adjust polygon priority in Admin Geography.`
          : null;

        // 2. Accuracy & Boundary Uncertainty Guard for DEVICE_GPS (never blocks explicit MAP_PIN / PLACE_SEARCH)
        const isDeviceGps = locationSource === "DEVICE_GPS";
        if (isDeviceGps && accuracyMeters !== null) {
          const isTooCoarseAnywhere = accuracyMeters > policy.hardMaxAccuracyMeters;
          const isPoorOutside = !winner && accuracyMeters > policy.acceptableMaxMeters;
          const isUncertainOutsideBoundary =
            !winner &&
            nearestOutsideEdgeMeters !== null &&
            nearestOutsideEdgeMeters <= accuracyMeters &&
            accuracyMeters > policy.excellentMaxMeters;
          const isUncertainInsideBoundary =
            Boolean(winner) &&
            accuracyMeters > policy.excellentMaxMeters &&
            winner.distanceToEdgeMeters !== null &&
            winner.distanceToEdgeMeters <= accuracyMeters;

          if (isTooCoarseAnywhere || isPoorOutside || isUncertainOutsideBoundary || isUncertainInsideBoundary) {
            const boundaryDist = winner?.distanceToEdgeMeters ?? nearestOutsideEdgeMeters;
            const isBoundaryReason = !isTooCoarseAnywhere && (isUncertainOutsideBoundary || isUncertainInsideBoundary);
            const resp: ServiceabilityResponse = {
              success: true,
              serviceable: false,
              status: "LOCATION_VERIFICATION_REQUIRED",
              reason: isBoundaryReason ? "BOUNDARY_UNCERTAINTY" : "POOR_GPS_ACCURACY",
              message: isBoundaryReason
                ? `Your GPS uncertainty radius (±${accuracyMeters}m) overlaps a service-area boundary ${boundaryDist}m away. Please confirm your exact pin on the map.`
                : `GPS accuracy is ±${accuracyMeters}m (exceeds ${isTooCoarseAnywhere ? policy.hardMaxAccuracyMeters : policy.acceptableMaxMeters}m threshold). Please retry GPS or confirm your exact pin on the map.`,
              requestId,
              location: baseLocation,
              address: resolvedAddress,
              addressResolutionStatus,
              matchedArea: null,
              overlappingAreas: sortedMatches.map((m) => toMatchedInfo(m, allowBoundaryPoints)),
              hierarchy: winner ? winner.hierarchy : emptyHierarchy(),
              configVersion,
              capabilities: defaultCapabilities(false),
              boundaryDistanceMeters: boundaryDist,
              uncertaintyRadiusMeters: accuracyMeters,
              overlapConflict: hasEqualPriorityConflict,
              overlapDiagnostic,
            };
            await LocationDiagnosticsEngine.record({
              requestId,
              appSource,
              platform,
              acquisitionMethod: locationSource,
              originalLatitude,
              originalLongitude,
              latitude: effectiveLat,
              longitude: effectiveLng,
              accuracyMeters,
              addressResolutionStatus,
              serviceabilityStatus: resp.status,
              failureReason: resp.reason,
              configurationVersion: configVersion,
            });
            return resp;
          }
        }

        // 3. Resolve address metadata independently if caller didn't pass structured address
        if (!resolvedAddress || (!resolvedAddress.district && !resolvedAddress.state)) {
          try {
            const addrRes = await AddressResolutionEngine.resolve({
              latitude: effectiveLat,
              longitude: effectiveLng,
              placeId,
            });
            addressResolutionStatus = addrRes.addressResolutionStatus;
            if (addrRes.address) {
              resolvedAddress = {
                ...addrRes.address,
                ...(resolvedAddress || {}),
                state: resolvedAddress?.state || addrRes.address.state,
                district: resolvedAddress?.district || addrRes.address.district,
                city: resolvedAddress?.city || addrRes.address.city,
                locality: resolvedAddress?.locality || addrRes.address.locality,
                pincode: resolvedAddress?.pincode || addrRes.address.pincode,
              };
            }
          } catch {
            addressResolutionStatus = "FAILED";
          }
        }

        // 4A. Point fell INSIDE one or more polygons!
        if (winner) {
          const matchedInfo = toMatchedInfo(winner, allowBoundaryPoints);
          const overlappingInfos = sortedMatches.map((m) => toMatchedInfo(m, allowBoundaryPoints));
          const dist = winner.area.district;

          if (hasEqualPriorityConflict) {
            const conflictResp: ServiceabilityResponse = {
              success: true,
              serviceable: false,
              status: "LOCATION_VERIFICATION_REQUIRED",
              reason: "OVERLAPPING_AREA_CONFLICT",
              message: overlapDiagnostic || "Conflicting overlapping service areas cover this location.",
              requestId,
              location: baseLocation,
              address: resolvedAddress,
              addressResolutionStatus,
              matchedArea: matchedInfo,
              overlappingAreas: overlappingInfos,
              hierarchy: winner.hierarchy,
              configVersion,
              capabilities: defaultCapabilities(false),
              boundaryDistanceMeters: winner.distanceToEdgeMeters,
              uncertaintyRadiusMeters: accuracyMeters,
              overlapConflict: true,
              overlapDiagnostic,
            };
            await this.cacheAndRecord(cacheKey, conflictResp, appSource, platform, locationSource, accuracyMeters, configVersion);
            return conflictResp;
          }

          const resp: ServiceabilityResponse = {
            success: true,
            serviceable: winner.effectiveActive,
            status: winner.effectiveActive ? "AVAILABLE" : "DISABLED",
            reason: winner.effectiveActive ? "COVERED_BY_ENABLED_POLYGON" : winner.blockedReason || "DISABLED",
            message: winner.effectiveActive
              ? `Delivery is available in ${winner.area.name}, ${dist?.displayName || dist?.name || ""}.`
              : `Service is currently disabled in ${winner.area.name} (${winner.blockedReason || "DISABLED"}).`,
            requestId,
            location: baseLocation,
            address: resolvedAddress,
            addressResolutionStatus,
            matchedArea: matchedInfo,
            overlappingAreas: overlappingInfos,
            hierarchy: winner.hierarchy,
            configVersion,
            capabilities: {
              allowCustomerBrowsing: Boolean(winner.effectiveActive && dist?.allowCustomerBrowsing),
              allowCustomerOrdering: Boolean(winner.effectiveActive && dist?.allowCustomerOrdering),
              allowSellerRegistration: Boolean(winner.effectiveActive && dist?.allowSellerRegistration),
              allowShopCreation: Boolean(winner.effectiveActive && dist?.allowShopCreation),
              deliveryEnabled: Boolean(winner.effectiveActive && dist?.isDeliveryEnabled && winner.area.deliveryEligible),
            },
            boundaryDistanceMeters: winner.distanceToEdgeMeters,
            uncertaintyRadiusMeters: accuracyMeters,
            overlapConflict: false,
            overlapDiagnostic: null,
          };

          await this.cacheAndRecord(cacheKey, resp, appSource, platform, locationSource, accuracyMeters, configVersion);
          return resp;
        }

        // 4B. Point is OUTSIDE ALL polygons!
        // STRICT RULE: NEVER match a nearby polygon, NEVER match by locality name, NEVER match by PIN code!
        // Only check if the resolved State or District itself is explicitly configured & DISABLED.
        const stateName = resolvedAddress?.state;
        const districtName = resolvedAddress?.district || resolvedAddress?.city;
        const stateRec = stateName ? stateMap.get(stateName.toLowerCase()) || null : null;

        if (stateRec && !stateRec.isActive) {
          const resp: ServiceabilityResponse = {
            success: true,
            serviceable: false,
            status: "DISABLED",
            reason: "DISABLED_BY_STATE",
            message: `AtlasBasket is currently disabled in ${stateRec.name}.`,
            requestId,
            location: baseLocation,
            address: resolvedAddress,
            addressResolutionStatus,
            matchedArea: null,
            overlappingAreas: [],
            hierarchy: { ...emptyHierarchy(), state: { id: stateRec.id, name: stateRec.name, isActive: false } },
            configVersion,
            capabilities: defaultCapabilities(false),
            boundaryDistanceMeters: nearestOutsideEdgeMeters,
          };
          await this.cacheAndRecord(cacheKey, resp, appSource, platform, locationSource, accuracyMeters, configVersion);
          return resp;
        }

        let resolvedDistrictRow: any = null;
        if (districtName && prisma.city && typeof prisma.city.findFirst === "function") {
          const canonicalDist = canonicalizeDistrictName(districtName, resolvedAddress?.city);
          try {
            resolvedDistrictRow = await prisma.city.findFirst({
              where: {
                ...(stateName ? { state: { equals: stateName, mode: "insensitive" } } : {}),
                OR: [
                  { name: { equals: canonicalDist, mode: "insensitive" } },
                  { displayName: { equals: canonicalDist, mode: "insensitive" } },
                  { name: { equals: districtName, mode: "insensitive" } },
                ],
              },
            });
          } catch {
            resolvedDistrictRow = null;
          }
        }

        if (resolvedDistrictRow && (!resolvedDistrictRow.isActive || resolvedDistrictRow.maintenanceMode || resolvedDistrictRow.launchStatus === "COMING_SOON" || resolvedDistrictRow.launchStatus === "PLANNED")) {
          const reason = !resolvedDistrictRow.isActive
            ? "DISABLED_BY_DISTRICT"
            : resolvedDistrictRow.maintenanceMode
            ? "DISTRICT_MAINTENANCE"
            : "DISTRICT_COMING_SOON";
          const resp: ServiceabilityResponse = {
            success: true,
            serviceable: false,
            status: "DISABLED",
            reason,
            message:
              resolvedDistrictRow.comingSoonMessage ||
              `AtlasBasket is currently disabled in ${resolvedDistrictRow.displayName || resolvedDistrictRow.name}.`,
            requestId,
            location: baseLocation,
            address: resolvedAddress,
            addressResolutionStatus,
            matchedArea: null,
            overlappingAreas: [],
            hierarchy: {
              ...emptyHierarchy(),
              state: { id: stateRec?.id, name: stateRec?.name || stateName, isActive: stateRec ? stateRec.isActive : true },
              district: {
                id: resolvedDistrictRow.id,
                name: resolvedDistrictRow.displayName || resolvedDistrictRow.name,
                isActive: Boolean(resolvedDistrictRow.isActive),
                maintenanceMode: Boolean(resolvedDistrictRow.maintenanceMode),
                launchStatus: resolvedDistrictRow.launchStatus,
              },
            },
            configVersion,
            capabilities: defaultCapabilities(false),
            boundaryDistanceMeters: nearestOutsideEdgeMeters,
          };
          await this.cacheAndRecord(cacheKey, resp, appSource, platform, locationSource, accuracyMeters, configVersion);
          return resp;
        }

        // 4C. Optional explicit admin-approved PIN fallback (disabled by default; NEVER overrides polygons)
        if (policy.pincodeFallbackEnabled && resolvedAddress?.pincode) {
          try {
            const pinModel = (prisma as any).pincode;
            if (pinModel && typeof pinModel.findUnique === "function") {
              const pinRow = await pinModel.findUnique({ where: { code: resolvedAddress.pincode.trim() } });
              if (pinRow && pinRow.isActive && pinRow.serviceableFallback && (!resolvedDistrictRow || resolvedDistrictRow.isActive)) {
                const pinResp: ServiceabilityResponse = {
                  success: true,
                  serviceable: true,
                  status: "AVAILABLE",
                  reason: "PINCODE_FALLBACK_POLICY",
                  message: `Service enabled under approved PIN fallback policy for ${pinRow.code}.`,
                  requestId,
                  location: baseLocation,
                  address: resolvedAddress,
                  addressResolutionStatus,
                  matchedArea: null,
                  overlappingAreas: [],
                  hierarchy: {
                    ...emptyHierarchy(),
                    state: { id: stateRec?.id, name: stateRec?.name || stateName, isActive: stateRec ? stateRec.isActive : null },
                    district: resolvedDistrictRow
                      ? {
                          id: resolvedDistrictRow.id,
                          name: resolvedDistrictRow.displayName || resolvedDistrictRow.name,
                          isActive: Boolean(resolvedDistrictRow.isActive),
                          maintenanceMode: Boolean(resolvedDistrictRow.maintenanceMode),
                          launchStatus: resolvedDistrictRow.launchStatus,
                        }
                      : { isActive: null },
                  },
                  configVersion,
                  capabilities: defaultCapabilities(true),
                  boundaryDistanceMeters: nearestOutsideEdgeMeters,
                  uncertaintyRadiusMeters: accuracyMeters,
                  pincodeFallbackUsed: true,
                };
                await this.cacheAndRecord(cacheKey, pinResp, appSource, platform, locationSource, accuracyMeters, configVersion);
                return pinResp;
              }
            }
          } catch {
            // Fall through to UNCONFIGURED
          }
        }

        // Record UNCONFIGURED demand privacy-consciously
        let unknownRecorded = false;
        let unknownId: string | null = null;
        if (input.recordUnknown !== false && role !== "ADMIN") {
          try {
            const rec = await LocationRequestService.recordLocationRequest({
              requestType: role === "SELLER" ? "SELLER" : role === "DELIVERY" ? "DELIVERY" : "CUSTOMER",
              source: appSource,
              classification: "UNCONFIGURED",
              customerId: input.customerId,
              sellerId: input.sellerId,
              state: stateName || "Unknown",
              district: districtName || undefined,
              city: resolvedAddress?.city || undefined,
              locality: resolvedAddress?.locality || resolvedAddress?.neighborhood || undefined,
              postalCode: resolvedAddress?.pincode || undefined,
              placeId: placeId || undefined,
              latitude: effectiveLat,
              longitude: effectiveLng,
            });
            unknownRecorded = Boolean(rec?.request);
            unknownId = rec?.request?.id || null;
          } catch {
            // Non-blocking
          }
        }

        // Distinguish geographic existence from delivery coverage when outside all configured polygons
        let matchedGeographicLocality: ServiceabilityResponse["matchedGeographicLocality"] = null;
        if (resolvedDistrictRow && (prisma as any).locality?.findMany) {
          try {
            const locLookup = (input.locality || resolvedAddress?.locality || resolvedAddress?.neighborhood || "").trim().toLowerCase();
            const pinLookup = (input.pincode || input.postalCode || resolvedAddress?.pincode || "").trim();
            if (locLookup || pinLookup) {
              const distLocalities = await (prisma as any).locality.findMany({
                where: { districtId: resolvedDistrictRow.id },
                include: { cityTown: true, subdivision: true },
              });
              const byExactName = locLookup
                ? (distLocalities || []).find(
                    (l: any) =>
                      String(l.name || "").toLowerCase() === locLookup ||
                      String(l.displayName || "").toLowerCase() === locLookup
                  )
                : null;
              const byAlias = !byExactName && locLookup
                ? (distLocalities || []).find(
                    (l: any) =>
                      Array.isArray(l.aliases) &&
                      l.aliases.some((al: string) => String(al).toLowerCase() === locLookup)
                  )
                : null;
              const byPin = !byExactName && !byAlias && pinLookup
                ? (distLocalities || []).find(
                    (l: any) => Array.isArray(l.postalCodes) && l.postalCodes.includes(pinLookup)
                  )
                : null;
              const geoLoc = byExactName || byAlias || byPin;
              if (geoLoc) {
                matchedGeographicLocality = {
                  id: geoLoc.id,
                  name: geoLoc.displayName || geoLoc.name,
                  subdivisionName: geoLoc.subdivision?.displayName || geoLoc.subdivision?.name || null,
                  townName: geoLoc.cityTown?.displayName || geoLoc.cityTown?.name || null,
                  postalCodes: Array.isArray(geoLoc.postalCodes) ? geoLoc.postalCodes : [],
                  verificationStatus: geoLoc.verificationStatus || undefined,
                  isVerified: Boolean(geoLoc.isVerified),
                  hasPolygon: false,
                  coverageMessage: "Geographic area added — delivery coverage not configured.",
                };
              }
            }
          } catch {
            // Ignore in minimal mock
          }
        }

        const resp: ServiceabilityResponse = {
          success: true,
          serviceable: false,
          status: "UNCONFIGURED",
          reason: "OUTSIDE_CONFIGURED_POLYGONS",
          message: matchedGeographicLocality
            ? `${matchedGeographicLocality.name} exists in geographic master data, but delivery coverage is not configured at these exact coordinates.`
            : "The selected location is outside all configured service areas.",
          requestId,
          location: baseLocation,
          address: resolvedAddress,
          addressResolutionStatus,
          matchedArea: null,
          matchedGeographicLocality,
          overlappingAreas: [],
          hierarchy: {
            ...emptyHierarchy(),
            state: { id: stateRec?.id, name: stateRec?.name || stateName, isActive: stateRec ? stateRec.isActive : null },
            district: resolvedDistrictRow
              ? {
                  id: resolvedDistrictRow.id,
                  name: resolvedDistrictRow.displayName || resolvedDistrictRow.name,
                  isActive: Boolean(resolvedDistrictRow.isActive),
                  maintenanceMode: Boolean(resolvedDistrictRow.maintenanceMode),
                  launchStatus: resolvedDistrictRow.launchStatus,
                }
              : { isActive: null },
          },
          configVersion,
          capabilities: defaultCapabilities(false),
          boundaryDistanceMeters: nearestOutsideEdgeMeters,
          unknownRequestRecorded: unknownRecorded,
          unknownRequestId: unknownId,
        };

        await this.cacheAndRecord(cacheKey, resp, appSource, platform, locationSource, accuracyMeters, configVersion);
        return resp;
      }

      // ───────────────────────────────────────────────────────────────────────
      // EXPLICIT REGION-ID EVALUATION (when no coordinates provided, e.g. rider district/zone selector)
      // ───────────────────────────────────────────────────────────────────────
      if (input.serviceAreaId) {
        let area: any = null;
        try {
          area = await prisma.serviceArea.findUnique({
            where: { id: input.serviceAreaId },
            include: { district: true, cityTown: true, locality: true, geometries: true } as any,
          });
        } catch {
          area = await prisma.serviceArea.findUnique({
            where: { id: input.serviceAreaId },
            include: { district: true, cityTown: true, locality: true },
          });
        }
        if (!area) {
          return {
            success: true,
            serviceable: false,
            status: "UNCONFIGURED",
            reason: "SERVICE_AREA_NOT_FOUND",
            message: "Selected service area does not exist.",
            requestId,
            location: baseLocation,
            address: resolvedAddress,
            addressResolutionStatus,
            matchedArea: null,
            overlappingAreas: [],
            hierarchy: emptyHierarchy(),
            configVersion,
            capabilities: defaultCapabilities(false),
            boundaryDistanceMeters: null,
          };
        }
        const publishedGeoms = Array.isArray((area as any).geometries)
          ? (area as any).geometries.filter((g: any) => !g.isDraft)
          : [];
        const geometryActive =
          publishedGeoms.length > 0 ? publishedGeoms.some((g: any) => g.isActive !== false) : true;
        const sRec = area.district?.state ? stateMap.get(area.district.state.toLowerCase()) || null : null;
        const hEval = evaluateAreaHierarchy(area, geometryActive, sRec, role);
        const matchObj: CandidateAreaMatch = {
          area,
          geometryId: null,
          priority: Number(area.priority || 0),
          areaSqMeters: 0,
          distanceToEdgeMeters: null,
          ...hEval,
        };
        const resp: ServiceabilityResponse = {
          success: true,
          serviceable: hEval.effectiveActive,
          status: hEval.effectiveActive ? "AVAILABLE" : "DISABLED",
          reason: hEval.effectiveActive ? "ENABLED" : hEval.blockedReason || "DISABLED",
          message: hEval.effectiveActive
            ? `Service is active in ${area.name}.`
            : `Service is disabled in ${area.name} (${hEval.blockedReason}).`,
          requestId,
          location: baseLocation,
          address: resolvedAddress,
          addressResolutionStatus,
          matchedArea: toMatchedInfo(matchObj),
          overlappingAreas: [],
          hierarchy: hEval.hierarchy,
          configVersion,
          capabilities: defaultCapabilities(hEval.effectiveActive),
          boundaryDistanceMeters: null,
        };
        return resp;
      }

      // District / Town lookup without coordinates (never declares polygon serviceability on behalf of missing coordinates for customer)
      const districtTerm = input.districtId
        ? null
        : canonicalizeDistrictName(resolvedAddress?.district || resolvedAddress?.city, resolvedAddress?.city);
      const distRow = input.districtId
        ? await prisma.city.findUnique({ where: { id: input.districtId } })
        : districtTerm
        ? await prisma.city.findFirst({
            where: {
              ...(resolvedAddress?.state ? { state: { equals: resolvedAddress.state, mode: "insensitive" } } : {}),
              OR: [
                { name: { equals: districtTerm, mode: "insensitive" } },
                { displayName: { equals: districtTerm, mode: "insensitive" } },
              ],
            },
          })
        : null;

      if (!distRow) {
        return {
          success: true,
          serviceable: false,
          status: "UNCONFIGURED",
          reason: "UNCONFIGURED_REGION",
          message: "The selected region is not configured for AtlasBasket.",
          requestId,
          location: baseLocation,
          address: resolvedAddress,
          addressResolutionStatus,
          matchedArea: null,
          overlappingAreas: [],
          hierarchy: emptyHierarchy(),
          configVersion,
          capabilities: defaultCapabilities(false),
          boundaryDistanceMeters: null,
        };
      }

      const sRec = distRow.state ? stateMap.get(distRow.state.toLowerCase()) || null : null;
      const stateBlocked = sRec && !sRec.isActive;
      const distBlocked =
        !distRow.isActive ||
        distRow.maintenanceMode ||
        distRow.launchStatus === "COMING_SOON" ||
        distRow.launchStatus === "PLANNED" ||
        (role === "DELIVERY" && !distRow.isDeliveryEnabled) ||
        (role === "SELLER" && (!distRow.isSellerEnabled || !distRow.allowSellerRegistration)) ||
        (role === "CUSTOMER" && !distRow.isCustomerEnabled);

      const ok = !stateBlocked && !distBlocked;
      if (!ok) {
        return {
          success: true,
          serviceable: false,
          status: "DISABLED",
          reason: stateBlocked ? "DISABLED_BY_STATE" : "DISABLED_BY_DISTRICT",
          message: `Operations are disabled in ${distRow.displayName || distRow.name}.`,
          requestId,
          location: baseLocation,
          address: resolvedAddress,
          addressResolutionStatus,
          matchedArea: null,
          overlappingAreas: [],
          hierarchy: {
            ...emptyHierarchy(),
            state: { id: sRec?.id, name: distRow.state, isActive: sRec ? sRec.isActive : true },
            district: {
              id: distRow.id,
              name: distRow.displayName || distRow.name,
              isActive: Boolean(distRow.isActive),
              maintenanceMode: Boolean(distRow.maintenanceMode),
              launchStatus: distRow.launchStatus,
              isCustomerEnabled: distRow.isCustomerEnabled,
              isSellerEnabled: distRow.isSellerEnabled,
              isDeliveryEnabled: distRow.isDeliveryEnabled,
            },
          },
          configVersion,
          capabilities: defaultCapabilities(false),
          boundaryDistanceMeters: null,
        };
      }

      // If district is active and caller also specified locality / postalCode / town without coordinates,
      // evaluate the matching child town/serviceArea/locality status explicitly.
      const lookupLocality = (input.locality || resolvedAddress?.locality || "").trim();
      const lookupPin = (input.pincode || input.postalCode || resolvedAddress?.pincode || "").trim();
      const lookupTown = (input.town || input.city || resolvedAddress?.city || "").trim();

      if ((lookupLocality || lookupPin) && prisma.serviceArea && typeof prisma.serviceArea.findMany === "function") {
        try {
          const districtAreas = await prisma.serviceArea.findMany({
            where: { districtId: distRow.id },
            include: { district: true, cityTown: true, locality: true },
          });
          const matchedAreaRow = (districtAreas || []).find((a: any) => {
            if (lookupLocality && String(a.name || "").toLowerCase() === lookupLocality.toLowerCase()) return true;
            if (lookupLocality && a.locality && String(a.locality.name || "").toLowerCase() === lookupLocality.toLowerCase()) return true;
            if (lookupPin && Array.isArray(a.postalCodes) && a.postalCodes.includes(lookupPin)) return true;
            return false;
          });
          if (matchedAreaRow) {
            const areaWithDist = { ...matchedAreaRow, district: matchedAreaRow.district || distRow };
            const hEval = evaluateAreaHierarchy(areaWithDist, true, sRec, role);
            const matchObj: CandidateAreaMatch = {
              area: areaWithDist,
              geometryId: null,
              priority: Number(areaWithDist.priority || 0),
              areaSqMeters: 0,
              distanceToEdgeMeters: null,
              ...hEval,
            };
            return {
              success: true,
              serviceable: hEval.effectiveActive,
              status: hEval.effectiveActive ? "AVAILABLE" : "DISABLED",
              reason: hEval.effectiveActive ? "ENABLED" : hEval.blockedReason || "DISABLED",
              message: hEval.effectiveActive
                ? `Operations are active in ${areaWithDist.name}.`
                : `Operations are disabled in ${areaWithDist.name} (${hEval.blockedReason}).`,
              requestId,
              location: baseLocation,
              address: resolvedAddress,
              addressResolutionStatus,
              matchedArea: toMatchedInfo(matchObj),
              overlappingAreas: [],
              hierarchy: hEval.hierarchy,
              configVersion,
              capabilities: defaultCapabilities(hEval.effectiveActive),
              boundaryDistanceMeters: null,
            };
          }
        } catch {
          // Fall through cleanly
        }
      }

      if (lookupTown && (prisma as any).cityTown && typeof (prisma as any).cityTown.findMany === "function") {
        try {
          const towns = await (prisma as any).cityTown.findMany({ where: { districtId: distRow.id } });
          const matchedTown = (towns || []).find(
            (t: any) =>
              String(t.name || "").toLowerCase() === lookupTown.toLowerCase() ||
              String(t.displayName || "").toLowerCase() === lookupTown.toLowerCase()
          );
          if (
            matchedTown &&
            (!matchedTown.isActive ||
              matchedTown.launchStatus === "PLANNED" ||
              matchedTown.launchStatus === "MAINTENANCE")
          ) {
            const townReason = !matchedTown.isActive
              ? "DISABLED_BY_CITY_TOWN"
              : matchedTown.launchStatus === "MAINTENANCE"
              ? "TOWN_MAINTENANCE"
              : "TOWN_COMING_SOON";
            return {
              success: true,
              serviceable: false,
              status: "DISABLED",
              reason: townReason,
              message: `Operations are disabled in ${matchedTown.displayName || matchedTown.name}.`,
              requestId,
              location: baseLocation,
              address: resolvedAddress,
              addressResolutionStatus,
              matchedArea: null,
              overlappingAreas: [],
              hierarchy: {
                ...emptyHierarchy(),
                state: { id: sRec?.id, name: distRow.state, isActive: sRec ? sRec.isActive : true },
                district: {
                  id: distRow.id,
                  name: distRow.displayName || distRow.name,
                  isActive: Boolean(distRow.isActive),
                },
                town: {
                  id: matchedTown.id,
                  name: matchedTown.displayName || matchedTown.name,
                  isActive: Boolean(matchedTown.isActive),
                  launchStatus: matchedTown.launchStatus,
                },
              },
              configVersion,
              capabilities: defaultCapabilities(false),
              boundaryDistanceMeters: null,
            };
          }
        } catch {
          // Fall through
        }
      }

      return {
        success: true,
        serviceable: true,
        status: "AVAILABLE",
        reason: "ENABLED",
        message: `Operations are active in ${distRow.displayName || distRow.name}.`,
        requestId,
        location: baseLocation,
        address: resolvedAddress,
        addressResolutionStatus,
        matchedArea: null,
        overlappingAreas: [],
        hierarchy: {
          ...emptyHierarchy(),
          state: { id: sRec?.id, name: distRow.state, isActive: sRec ? sRec.isActive : true },
          district: {
            id: distRow.id,
            name: distRow.displayName || distRow.name,
            isActive: Boolean(distRow.isActive),
            maintenanceMode: Boolean(distRow.maintenanceMode),
            launchStatus: distRow.launchStatus,
            isCustomerEnabled: distRow.isCustomerEnabled,
            isSellerEnabled: distRow.isSellerEnabled,
            isDeliveryEnabled: distRow.isDeliveryEnabled,
          },
        },
        configVersion,
        capabilities: defaultCapabilities(true),
        boundaryDistanceMeters: null,
      };
    } catch (err: any) {
      await LocationDiagnosticsEngine.record({
        requestId,
        appSource,
        platform,
        acquisitionMethod: locationSource,
        originalLatitude,
        originalLongitude,
        latitude: coordCheck.valid ? coordCheck.latitude : null,
        longitude: coordCheck.valid ? coordCheck.longitude : null,
        accuracyMeters,
        serviceabilityStatus: "SERVICEABILITY_CHECK_FAILED",
        failureReason: err?.message || "INTERNAL_ERROR",
        errorCategory: "SERVICEABILITY_ENGINE_ERROR",
        configurationVersion: configVersion,
      });
      return {
        success: false,
        serviceable: false,
        status: "SERVICEABILITY_CHECK_FAILED",
        reason: "SERVICEABILITY_CHECK_FAILED",
        message: "Unable to complete serviceability verification at this moment. Please retry.",
        requestId,
        location: baseLocation,
        address: resolvedAddress,
        addressResolutionStatus,
        matchedArea: null,
        overlappingAreas: [],
        hierarchy: emptyHierarchy(),
        configVersion,
        capabilities: defaultCapabilities(false),
        boundaryDistanceMeters: null,
      };
    }
  }

  private static async cacheAndRecord(
    cacheKey: string,
    resp: ServiceabilityResponse,
    appSource: string,
    platform: string,
    locationSource: CanonicalLocationSource,
    accuracyMeters: number | null,
    configVersion: number
  ): Promise<void> {
    if (resp.success && isRedisReady()) {
      try {
        await cacheStore.set(cacheKey, JSON.stringify(resp), 120_000);
      } catch {
        // Non-blocking
      }
    }
    await LocationDiagnosticsEngine.record({
      requestId: resp.requestId,
      appSource,
      platform,
      acquisitionMethod: locationSource,
      originalLatitude: resp.location.originalLatitude,
      originalLongitude: resp.location.originalLongitude,
      latitude: resp.location.selectedLatitude,
      longitude: resp.location.selectedLongitude,
      accuracyMeters,
      addressResolutionStatus: resp.addressResolutionStatus,
      serviceabilityStatus: resp.status,
      matchedServiceAreaId: resp.matchedArea?.id || null,
      matchedServiceAreaName: resp.matchedArea?.name || null,
      failureReason: resp.serviceable ? null : resp.reason,
      configurationVersion: configVersion,
    });
  }
}
