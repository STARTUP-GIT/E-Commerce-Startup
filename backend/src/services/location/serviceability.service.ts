import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { GoogleMapsService, parseGoogleAddressComponents } from "../../modules/delivery/services/googleMaps.service.js";
import { LocationConfigService } from "./locationConfig.service.js";
import {
    computeDistanceMeters,
    evaluateAreaBoundaryMatch,
    extractBoundaryCircle,
    extractBoundaryPolygon,
    isPointInPolygon,
    isValidCoordinatePair,
    type LatLngPoint,
} from "./spatial.service.js";
import { LocationRequestService, normalizeTextKey } from "./locationRequest.service.js";
import { LocationDiagnosticsService, generateLocationRequestId } from "./locationDiagnostics.service.js";

export type CanonicalAvailabilityStatus =
    | "AVAILABLE"
    | "DISABLED"
    | "UNCONFIGURED"
    | "LOCATION_REQUIRED"
    | "LOCATION_VERIFICATION_REQUIRED";

export type ServiceabilityStatus =
    | "AVAILABLE"
    | "DISABLED"
    | "UNCONFIGURED"
    | "COMING_SOON"
    | "DISTRICT_DISABLED"
    | "TOWN_DISABLED"
    | "LOCALITY_DISABLED"
    | "SERVICE_AREA_DISABLED"
    | "CUSTOMER_UNAVAILABLE"
    | "SELLER_UNAVAILABLE"
    | "MAINTENANCE"
    | "LOCATION_UNRESOLVED"
    | "SERVICEABLE"
    | "NOT_SERVICEABLE"
    | "UNKNOWN";

export interface ServiceabilityCheckParams {
    stateId?: string;
    districtId?: string;
    townId?: string;
    localityId?: string;
    serviceAreaId?: string;
    state?: string;
    district?: string;
    city?: string;
    town?: string;
    serviceArea?: string;
    locality?: string;
    sublocality?: string;
    neighbourhood?: string;
    area?: string;
    candidateAreas?: string[];
    road?: string;
    street?: string;
    postalCode?: string;
    pincode?: string;
    address?: string;
    placeId?: string;
    latitude?: number;
    longitude?: number;
    lat?: number;
    lng?: number;
    accuracyMeters?: number | null;
    locationSource?: string;
    requestId?: string;
    userRole?: "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
    source?: string;
    recordUnknown?: boolean;
    customerId?: string;
    sellerId?: string;
}

export interface MatchedServiceAreaSummary {
    id: string;
    name: string;
    districtId: string;
    districtName: string;
    townId?: string | null;
    townName?: string | null;
    localityId?: string | null;
    localityName?: string | null;
    postalCodes: string[];
    isActive: boolean;
    deliveryEligible: boolean;
    effectiveActive: boolean;
    priority: number;
    hasBoundary?: boolean;
    boundaryMatchType?: "POLYGON" | "CIRCLE" | "NONE";
}

export interface ServiceabilityCheckResult {
    requestId?: string;
    status: CanonicalAvailabilityStatus;
    availabilityStatus: CanonicalAvailabilityStatus;
    serviceable: boolean;
    isServiceable: boolean;
    reason: string;
    detailStatus: ServiceabilityStatus;
    inheritedStatus: string;
    coordinates: { lat: number; lng: number } | null;
    gpsAccuracyMeters?: number | null;
    accuracyMeters?: number | null;
    locationSource?: string;
    boundaryDistanceMeters?: number | null;
    resolvedAddress: {
        formattedAddress?: string;
        doorNo?: string;
        buildingName?: string;
        road?: string;
        cross?: string;
        neighbourhood?: string;
        sublocality?: string;
        locality?: string;
        city?: string;
        town?: string;
        district?: string;
        state?: string;
        pincode?: string;
        country?: string;
        placeId?: string;
    } | null;
    districtId?: string;
    townId?: string;
    localityId?: string;
    serviceAreaId?: string;
    state?: string;
    district?: string;
    city?: string;
    town?: string;
    serviceArea?: string;
    locality?: string;
    postalCode?: string;
    pincode?: string;
    latitude?: number;
    longitude?: number;
    matchedServiceArea?: MatchedServiceAreaSummary | null;
    overlappingServiceAreas?: MatchedServiceAreaSummary[];
    hierarchyStatus?: {
        stateActive: boolean;
        districtActive: boolean;
        townActive: boolean | null;
        localityActive: boolean | null;
        serviceAreaActive: boolean | null;
    };
    unknownRequestRecorded?: boolean;
    unknownRequestId?: string | null;
    configurationVersion: number;
    message: string;
    comingSoonMessage?: string | null;
    launchAnnouncement?: string | null;
    customerNotice?: string | null;
    sellerNotice?: string | null;
    allowCustomerBrowsing: boolean;
    allowCustomerOrdering: boolean;
    allowSellerRegistration: boolean;
    allowShopCreation: boolean;
    deliveryEnabled: boolean;
    availableStates?: Array<{ id: string; name: string }>;
    availableDistricts?: Array<{ id: string; name: string; state: string }>;
}

export interface GeocodeLocationResult {
    placeId?: string;
    doorNo?: string;
    buildingName?: string;
    street?: string;
    cross?: string;
    neighbourhood?: string;
    area?: string;
    sublocality?: string;
    locality?: string;
    landmark?: string;
    addressLine1?: string;
    addressLine2?: string;
    state: string;
    district: string;
    city: string;
    country?: string;
    serviceArea?: string;
    postalCode?: string;
    latitude: number;
    longitude: number;
    formattedAddress?: string;
    precision?: string;
    hasMissingDoorNo?: boolean;
    nearestRoadName?: string;
    snappedRoadPoint?: { lat: number; lng: number };
    geocodeStatus?: string;
    geocodeError?: string;
    candidateAreas?: string[];
    addressCandidates?: string[];
    selectedReason?: string;
    evaluatedCandidatesCount?: number;
    candidateScores?: Array<{
        index: number;
        address: string;
        locationType: string;
        types: string[];
        distanceMeters: number;
        score: number;
        reasons: string[];
        extractedNeighborhood?: string;
        extractedRoute?: string;
    }>;
}

export interface EvaluatedGeocodeCandidate {
    index: number;
    address: string;
    locationType: string;
    types: string[];
    distanceMeters: number;
    score: number;
    reasons: string[];
    hasRoute: boolean;
    hasDoorOrPremise: boolean;
    hasNeighborhood: boolean;
    extractedNeighborhood?: string;
    extractedRoute?: string;
    extractedPostal?: string;
    extractedLocality?: string;
    extractedDistrict?: string;
    extractedState?: string;
}

export interface AddressSearchResult {
    placeId: string;
    formattedAddress: string;
    mainText?: string;
    secondaryText?: string;
    isGooglePlace?: boolean;
    types?: string[];
    latitude?: number;
    longitude?: number;
    doorNo?: string;
    buildingName?: string;
    street?: string;
    cross?: string;
    area?: string;
    locality?: string;
    landmark?: string;
    city: string;
    district: string;
    state: string;
    postalCode?: string;
    country: string;
    hasMissingDoorNo: boolean;
}

export type { LatLngPoint };
export { extractBoundaryPolygon, extractBoundaryCircle, isPointInPolygon };

export function evaluateBoundaryMatch(
    lat: number,
    lng: number,
    boundaries: any
): { matched: boolean; matchType: "POLYGON" | "CIRCLE" | "NONE"; distanceMeters: number | null } {
    const res = evaluateAreaBoundaryMatch(lat, lng, boundaries);
    return { matched: res.matched, matchType: res.matchType, distanceMeters: res.distanceMeters };
}

export const DISTRICT_ALIASES: Record<string, string> = {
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
    "belagavi district": "Belagavi",
    bellary: "Ballari",
    "bellary district": "Ballari",
    ballari: "Ballari",
    "ballari district": "Ballari",
    bijapur: "Vijayapura",
    "bijapur district": "Vijayapura",
    vijayapura: "Vijayapura",
    "vijayapura district": "Vijayapura",
    gulbarga: "Kalaburagi",
    "gulbarga district": "Kalaburagi",
    kalaburagi: "Kalaburagi",
    "kalaburagi district": "Kalaburagi",
    chikmagalur: "Chikkamagaluru",
    "chikmagalur district": "Chikkamagaluru",
    chickmagalur: "Chikkamagaluru",
    chikkamagaluru: "Chikkamagaluru",
    "chikkamagaluru district": "Chikkamagaluru",
    tumkur: "Tumakuru",
    "tumkur district": "Tumakuru",
    tumakuru: "Tumakuru",
    "tumakuru district": "Tumakuru",
    shimoga: "Shivamogga",
    "shimoga district": "Shivamogga",
    shivamogga: "Shivamogga",
    "shivamogga district": "Shivamogga",
    mangalore: "Dakshina Kannada",
    "mangalore district": "Dakshina Kannada",
    mangaluru: "Dakshina Kannada",
    "mangaluru district": "Dakshina Kannada",
    "dakshina kannada": "Dakshina Kannada",
    "dakshina kannada district": "Dakshina Kannada",
    "uttara kannada": "Uttara Kannada",
    "uttara kannada district": "Uttara Kannada",
    hubli: "Dharwad",
    "hubli district": "Dharwad",
    hubballi: "Dharwad",
    dharwad: "Dharwad",
    "dharwad district": "Dharwad",
    "dharwad-hubli": "Dharwad",
    coorg: "Kodagu",
    "coorg district": "Kodagu",
    kodagu: "Kodagu",
    "kodagu district": "Kodagu",
    chamarajanagar: "Chamarajanagar",
    "chamarajanagar district": "Chamarajanagar",
    chamarajanagara: "Chamarajanagar",
    ramanagara: "Ramanagara",
    "ramanagara district": "Ramanagara",
    ramnagaram: "Ramanagara",
    vijayanagara: "Vijayanagara",
    "vijayanagara district": "Vijayanagara",
    vijayanagar: "Vijayanagara",
    hassan: "Hassan",
    "hassan district": "Hassan",
    haveri: "Haveri",
    "haveri district": "Haveri",
    mandya: "Mandya",
    "mandya district": "Mandya",
    udupi: "Udupi",
    "udupi district": "Udupi",
    yadgir: "Yadgir",
    "yadgir district": "Yadgir",
    raichur: "Raichur",
    "raichur district": "Raichur",
    koppal: "Koppal",
    "koppal district": "Koppal",
    kolar: "Kolar",
    "kolar district": "Kolar",
    gadag: "Gadag",
    "gadag district": "Gadag",
    davanagere: "Davanagere",
    "davanagere district": "Davanagere",
    chitradurga: "Chitradurga",
    "chitradurga district": "Chitradurga",
    chikkaballapur: "Chikkaballapur",
    "chikkaballapur district": "Chikkaballapur",
    bidar: "Bidar",
    "bidar district": "Bidar",
    bagalkote: "Bagalkote",
    "bagalkote district": "Bagalkote",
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

export function normalizeDistrictName(rawName?: string, cityHint?: string): string {
    if (!rawName) return "";
    const trimmed = rawName.trim();
    const lower = trimmed.toLowerCase();
    if (DISTRICT_ALIASES[lower]) return DISTRICT_ALIASES[lower];
    if (DIVISION_FALLBACK_ALIASES[lower]) {
        if (cityHint?.trim()) {
            const cityLower = cityHint.trim().toLowerCase();
            if (DISTRICT_ALIASES[cityLower]) return DISTRICT_ALIASES[cityLower];
        }
        return DIVISION_FALLBACK_ALIASES[lower];
    }
    const stripped = trimmed.replace(/\s+(district|dist\.?|taluk|taluka|city)$/i, "").trim();
    if (DISTRICT_ALIASES[stripped.toLowerCase()]) return DISTRICT_ALIASES[stripped.toLowerCase()];
    return stripped || trimmed;
}

const TOKEN_EQUIVALENTS: Record<string, string> = {
    mysore: "mysuru",
    mysuru: "mysuru",
    bangalore: "bengaluru",
    bengaluru: "bengaluru",
    nanjangud: "nanjangudu",
    nanjangudu: "nanjangudu",
    tnarasipura: "tirumakudalnarsipur",
    tirumakudalnarsipur: "tirumakudalnarsipur",
    tirumakudalnarasipura: "tirumakudalnarsipur",
    krnagar: "krishnarajanagara",
    krnagara: "krishnarajanagara",
    krishnarajanagara: "krishnarajanagara",
    hdkote: "heggadadevanakote",
    heggadadevanakote: "heggadadevanakote",
    vijayanagar: "vijayanagara",
    vijayanagara: "vijayanagara",
    kuvempunagar: "kuvempunagara",
    kuvempunagara: "kuvempunagara",
    bogadi: "bhogadi",
    bhogadi: "bhogadi",
};

export function normalizeLocationToken(raw?: string | null): string {
    if (!raw) return "";
    const cleaned = raw
        .toLowerCase()
        .replace(/&/g, " and ")
        .replace(/[^a-z0-9\s]/g, " ")
        .replace(/\b(district|dist|taluk|taluka|city|town|stage|phase|block|extension|extn|layout|nagar|nagara|colony)\b/g, " ")
        .replace(/\s+/g, "")
        .trim();
    const rawCompact = raw.toLowerCase().replace(/[^a-z0-9]/g, "");
    return TOKEN_EQUIVALENTS[rawCompact] || TOKEN_EQUIVALENTS[cleaned] || rawCompact || cleaned;
}

function boundedLevenshtein(a: string, b: string): number {
    if (a === b) return 0;
    if (Math.abs(a.length - b.length) > 2) return 99;
    const dp: number[][] = Array.from({ length: a.length + 1 }, () => Array(b.length + 1).fill(0));
    for (let i = 0; i <= a.length; i++) dp[i][0] = i;
    for (let j = 0; j <= b.length; j++) dp[0][j] = j;
    for (let i = 1; i <= a.length; i++) {
        for (let j = 1; j <= b.length; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
        }
    }
    return dp[a.length][b.length];
}

export function areLocationNamesSimilar(a?: string | null, b?: string | null): boolean {
    if (!a || !b) return false;
    const la = a.trim().toLowerCase();
    const lb = b.trim().toLowerCase();
    if (!la || !lb) return false;
    if (la === lb) return true;
    const ta = normalizeLocationToken(a);
    const tb = normalizeLocationToken(b);
    if (!ta || !tb) return false;
    if (ta === tb) return true;
    if (ta.length >= 5 && tb.length >= 5 && boundedLevenshtein(ta, tb) <= (Math.min(ta.length, tb.length) >= 8 ? 2 : 1)) {
        return true;
    }
    return false;
}

function areaHasSpatialGeometry(area: any): boolean {
    if (!area) return false;
    if (area.geometryType && area.geometryType !== "NONE") return true;
    if (area.polygonGeoJson) return true;
    if (area.boundaries && (extractBoundaryPolygon(area.boundaries) || extractBoundaryCircle(area.boundaries)?.radiusMeters)) {
        return true;
    }
    return false;
}

function computeEffectiveHierarchyForArea(
    area: any,
    district: any,
    stateActive: boolean,
    cityTowns: any[],
    localities: any[],
    isDeliveryRole: boolean
): { effectiveActive: boolean; blockedReason: string | null } {
    if (!stateActive) return { effectiveActive: false, blockedReason: "DISABLED_BY_STATE" };
    if (!district?.isActive) return { effectiveActive: false, blockedReason: "DISABLED_BY_DISTRICT" };
    if (district.maintenanceMode) return { effectiveActive: false, blockedReason: "MAINTENANCE" };
    if (district.launchStatus === "COMING_SOON" || district.launchStatus === "PLANNED") {
        return { effectiveActive: false, blockedReason: "COMING_SOON" };
    }
    const parentTown = area.cityTown || (area.cityTownId ? cityTowns.find((t: any) => t.id === area.cityTownId) : null);
    if (parentTown && !parentTown.isActive) return { effectiveActive: false, blockedReason: "DISABLED_BY_CITY" };
    const parentLocality = area.locality || (area.localityId ? localities.find((l: any) => l.id === area.localityId) : null);
    if (parentLocality && !parentLocality.isActive) return { effectiveActive: false, blockedReason: "DISABLED_BY_LOCALITY" };
    if (!area.isActive) return { effectiveActive: false, blockedReason: "DISABLED_BY_SERVICE_AREA" };
    if (isDeliveryRole && !area.deliveryEligible) return { effectiveActive: false, blockedReason: "DELIVERY_DISABLED_BY_SERVICE_AREA" };
    return { effectiveActive: true, blockedReason: null };
}

function toMatchedSummary(
    area: any,
    district: any,
    town: any,
    locality: any,
    effectiveActive: boolean,
    boundaryMatchType: "POLYGON" | "CIRCLE" | "NONE"
): MatchedServiceAreaSummary {
    return {
        id: area.id,
        name: area.name,
        districtId: district.id,
        districtName: district.displayName || district.name,
        townId: town?.id || area.cityTownId || null,
        townName: town ? town.displayName || town.name : null,
        localityId: locality?.id || area.localityId || null,
        localityName: locality ? locality.displayName || locality.name : null,
        postalCodes: area.postalCodes || [],
        isActive: Boolean(area.isActive),
        deliveryEligible: Boolean(area.deliveryEligible),
        effectiveActive,
        priority: Number(area.priority || 0),
        hasBoundary: areaHasSpatialGeometry(area),
        boundaryMatchType,
    };
}

/**
 * Deterministic overlap resolution priority:
 * 1. Explicit Admin `priority` DESC
 * 2. Geometry type (`POLYGON` before `CIRCLE`)
 * 3. Effective availability (`effectiveActive` true before false)
 * 4. Smaller spatial area (more specific sub-zone wins over broader zone)
 * 5. Deterministic tie-breaker: `id` ASC
 */
function rankOverlappingGeoMatches<
    T extends {
        area: any;
        matchType: "POLYGON" | "CIRCLE";
        distanceMeters: number;
        distanceToEdgeMeters?: number | null;
        areaSqMeters: number | null;
        effectiveActive: boolean;
    }
>(matches: T[]): T[] {
    return [...matches].sort((a, b) => {
        const prioDiff = Number(b.area.priority || 0) - Number(a.area.priority || 0);
        if (prioDiff !== 0) return prioDiff;

        if (a.matchType !== b.matchType) {
            return a.matchType === "POLYGON" ? -1 : 1;
        }

        if (a.effectiveActive !== b.effectiveActive) {
            return a.effectiveActive ? -1 : 1;
        }

        const areaA = a.areaSqMeters ?? Number.MAX_SAFE_INTEGER;
        const areaB = b.areaSqMeters ?? Number.MAX_SAFE_INTEGER;
        if (Math.abs(areaA - areaB) > 10) {
            return areaA - areaB;
        }

        if (a.distanceMeters !== b.distanceMeters) {
            return a.distanceMeters - b.distanceMeters;
        }

        return String(a.area.id).localeCompare(String(b.area.id));
    });
}

function selectLegacyTextMatchingArea(
    areas: any[],
    opts: {
        serviceAreaId?: string;
        localityId?: string;
        areaName?: string;
        postalCode?: string;
        matchedTownId?: string;
        cityTowns?: any[];
        localities?: any[];
        isDeliveryRole?: boolean;
        allowPostalFallback?: boolean;
    }
): { area: any | null; matchedByPostalOnly: boolean } {
    if (!Array.isArray(areas) || areas.length === 0) {
        return { area: null, matchedByPostalOnly: false };
    }

    let bestArea: any = null;
    let bestScore = 0;
    let bestPostalOnly = false;

    for (const area of areas) {
        let score = 0;
        let nameMatched = false;

        if (opts.serviceAreaId && area.id === opts.serviceAreaId) {
            score += 1200;
            nameMatched = true;
        }

        if (opts.localityId && area.localityId === opts.localityId) {
            score += 700;
            nameMatched = true;
        }

        if (opts.areaName) {
            const target = opts.areaName.trim().toLowerCase();
            if (area.name.toLowerCase() === target) {
                score += 450;
                nameMatched = true;
            } else if (areLocationNamesSimilar(area.name, opts.areaName)) {
                score += 320;
                nameMatched = true;
            } else if (area.locality) {
                const loc = area.locality;
                const aliases: string[] = Array.isArray(loc.aliases) ? loc.aliases : [];
                if (
                    loc.name.toLowerCase() === target ||
                    areLocationNamesSimilar(loc.name, opts.areaName) ||
                    aliases.some((al) => areLocationNamesSimilar(al, opts.areaName))
                ) {
                    score += 340;
                    nameMatched = true;
                }
            }
        }

        // Only allow PIN code fallback if no explicit conflicting locality name was supplied AND caller allows postal fallback
        if (!nameMatched && opts.allowPostalFallback && opts.postalCode && Array.isArray(area.postalCodes) && area.postalCodes.includes(opts.postalCode)) {
            if (!opts.areaName) {
                score += 180;
            }
        } else if (nameMatched && opts.postalCode && Array.isArray(area.postalCodes) && area.postalCodes.includes(opts.postalCode)) {
            score += 90;
        }

        if (score === 0) continue;

        if (opts.matchedTownId && area.cityTownId === opts.matchedTownId) {
            score += 70;
        }

        const parentTown = area.cityTownId && opts.cityTowns ? opts.cityTowns.find((t: any) => t.id === area.cityTownId) : null;
        const townEnabled = parentTown ? Boolean(parentTown.isActive) : true;
        const areaEnabled = Boolean(area.isActive) && (!opts.isDeliveryRole || Boolean(area.deliveryEligible));
        if (townEnabled && areaEnabled) score += 25;

        if (score > bestScore) {
            bestScore = score;
            bestArea = area;
            bestPostalOnly = !nameMatched;
        }
    }

    return { area: bestArea, matchedByPostalOnly: bestPostalOnly };
}

export class ServiceabilityService {
    /**
     * Authoritative Central Serviceability Engine:
     * State -> District -> Town/City -> Locality -> Geographic Service Area (Polygon/Circle).
     */
    static async checkServiceability(params: ServiceabilityCheckParams): Promise<ServiceabilityCheckResult> {
        const requestId = params.requestId || generateLocationRequestId();
        const role = (params.userRole || "CUSTOMER").toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
        const rawLat = params.latitude ?? params.lat;
        const rawLng = params.longitude ?? params.lng;
        const hasValidCoords = isValidCoordinatePair(rawLat, rawLng);
        const accuracyMeters =
            typeof params.accuracyMeters === "number" && Number.isFinite(params.accuracyMeters)
                ? Math.round(params.accuracyMeters)
                : null;
        const locationSource = params.locationSource || (hasValidCoords ? "DEVICE_GPS" : "MANUALLY_ENTERED");

        const evalState = { geocodeStatus: null as string | null };
        const result = await ServiceabilityService._evaluateServiceability(
            { ...params, requestId, accuracyMeters, locationSource },
            evalState
        );

        const finalResult: ServiceabilityCheckResult = {
            ...result,
            requestId,
            gpsAccuracyMeters: accuracyMeters,
            accuracyMeters,
            locationSource,
        };

        await LocationDiagnosticsService.record({
            requestId,
            appSource: params.source || `${role}_API`,
            acquisitionMethod: locationSource,
            latitude: hasValidCoords ? Number(rawLat) : null,
            longitude: hasValidCoords ? Number(rawLng) : null,
            accuracyMeters,
            geocodeStatus: evalState.geocodeStatus,
            serviceabilityStatus: finalResult.status,
            matchedServiceAreaId: finalResult.matchedServiceArea?.id || finalResult.serviceAreaId || null,
            matchedServiceAreaName: finalResult.matchedServiceArea?.name || finalResult.serviceArea || null,
            failureReason: finalResult.serviceable ? null : finalResult.reason,
            configurationVersion: finalResult.configurationVersion,
        });

        return finalResult;
    }

    private static async _evaluateServiceability(
        params: ServiceabilityCheckParams,
        evalState: { geocodeStatus: string | null }
    ): Promise<ServiceabilityCheckResult> {
        let rawState = params.state?.trim() || "";
        let rawDistrict = params.district?.trim() || "";
        let rawCity = params.city?.trim() || "";
        let rawTown = params.town?.trim() || "";
        let rawNeighbourhood = (params.neighbourhood || params.area || "").trim();
        let rawSublocality = (params.sublocality || "").trim();
        let rawServiceArea = (params.serviceArea || params.locality || rawNeighbourhood || rawSublocality || "").trim();
        let rawRoad = (params.road || params.street || "").trim();
        let rawFormattedAddress = params.address?.trim() || "";
        let rawPlaceId = params.placeId?.trim() || "";
        let postalCode = (params.postalCode || params.pincode || "").trim().replace(/\s+/g, "");
        const candidateAreasList: string[] = [];
        const pushCandidate = (v?: string | null) => {
            const clean = (v || "").trim();
            if (clean && !candidateAreasList.some((x) => x.toLowerCase() === clean.toLowerCase())) {
                candidateAreasList.push(clean);
            }
        };
        pushCandidate(params.serviceArea);
        pushCandidate(params.neighbourhood);
        pushCandidate(params.area);
        pushCandidate(params.sublocality);
        pushCandidate(params.locality);
        for (const c of params.candidateAreas || []) pushCandidate(c);

        if (!postalCode && rawFormattedAddress) {
            const pinMatch = rawFormattedAddress.match(/\b([1-9]\d{5})\b/);
            if (pinMatch) postalCode = pinMatch[1];
        }

        const rawLat = params.latitude ?? params.lat;
        const rawLng = params.longitude ?? params.lng;
        const latProvided = rawLat !== undefined && rawLat !== null && String(rawLat).trim() !== "";
        const lngProvided = rawLng !== undefined && rawLng !== null && String(rawLng).trim() !== "";
        const hasAnyCoordInput = latProvided || lngProvided;
        let hasValidCoords = isValidCoordinatePair(rawLat, rawLng);
        let lat = hasValidCoords ? Number(rawLat) : undefined;
        let lng = hasValidCoords ? Number(rawLng) : undefined;
        const accuracyMeters =
            typeof params.accuracyMeters === "number" && Number.isFinite(params.accuracyMeters)
                ? Math.round(params.accuracyMeters)
                : null;

        const role = (params.userRole || "CUSTOMER").toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST" | "ADMIN";
        const isDeliveryRole = role === "DELIVERY";
        const configurationVersion = await LocationConfigService.getVersion();

        let activeStates: Array<{ id: string; name: string }> = [];
        try {
            activeStates = await prisma.state.findMany({
                where: { isActive: true },
                select: { id: true, name: true },
                orderBy: { name: "asc" },
            });
        } catch {
            activeStates = [];
        }

        const activeDistrictWhere: any = {
            isActive: true,
            maintenanceMode: false,
            launchStatus: "LAUNCHED",
        };
        if (activeStates.length > 0) {
            activeDistrictWhere.state = { in: activeStates.map((s) => s.name) };
        }

        let activeDistricts: Array<{ id: string; name: string; state: string }> = [];
        try {
            activeDistricts = await prisma.city.findMany({
                where: activeDistrictWhere,
                select: { id: true, name: true, state: true },
                orderBy: { name: "asc" },
            });
        } catch {
            activeDistricts = [];
        }

        // Resolve placeId when provided without coordinates or structured fields
        if (rawPlaceId && (!hasValidCoords || (!rawDistrict && !rawCity && !postalCode))) {
            try {
                const { place } = await ServiceabilityService.getPlaceDetails(rawPlaceId);
                if (place) {
                    if (!hasValidCoords && isValidCoordinatePair(place.latitude, place.longitude)) {
                        lat = Number(place.latitude);
                        lng = Number(place.longitude);
                        hasValidCoords = true;
                    }
                    rawState = rawState || place.state || "";
                    rawDistrict = rawDistrict || place.district || "";
                    rawCity = rawCity || place.city || "";
                    rawServiceArea = rawServiceArea || place.area || place.locality || "";
                    rawRoad = rawRoad || place.street || "";
                    rawFormattedAddress = rawFormattedAddress || place.formattedAddress || "";
                    postalCode = postalCode || place.postalCode || "";
                }
            } catch {
                // Continue with remaining inputs
            }
        }

        const hasStructuredText = Boolean(
            params.stateId ||
                params.districtId ||
                params.townId ||
                params.localityId ||
                params.serviceAreaId ||
                rawState ||
                rawDistrict ||
                rawCity ||
                rawTown ||
                rawServiceArea ||
                postalCode
        );

        // If caller explicitly supplied malformed / (0,0) coordinates with no valid structured fallback
        if (hasAnyCoordInput && !hasValidCoords && !hasStructuredText) {
            return {
                status: "LOCATION_VERIFICATION_REQUIRED",
                availabilityStatus: "LOCATION_VERIFICATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "INVALID_COORDINATES",
                detailStatus: "LOCATION_UNRESOLVED",
                inheritedStatus: "LOCATION_UNRESOLVED",
                coordinates: null,
                resolvedAddress: null,
                configurationVersion,
                message: "Provided GPS coordinates are invalid or incomplete. Please re-select or verify your location.",
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        if (!hasStructuredText && !hasValidCoords) {
            return {
                status: "LOCATION_REQUIRED",
                availabilityStatus: "LOCATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "LOCATION_REQUIRED",
                detailStatus: "UNKNOWN",
                inheritedStatus: "NOT_CONFIGURED",
                coordinates: null,
                resolvedAddress: null,
                configurationVersion,
                message: "Please select or provide a location to check service availability.",
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // Load states lookup map for fast hierarchical checks
        let allStatesList: Array<{ id: string; name: string; isActive: boolean }> = [];
        try {
            allStatesList = await prisma.state.findMany({ select: { id: true, name: true, isActive: true } });
        } catch {
            allStatesList = activeStates.map((s) => ({ ...s, isActive: true }));
        }
        const stateActiveMap = new Map(allStatesList.map((s) => [s.name.toLowerCase(), s]));

        // 1. Primary Geographic Matching by Coordinates (Point-in-Polygon & Circle)
        let geoMatches: Array<{
            area: any;
            matchType: "POLYGON" | "CIRCLE";
            distanceMeters: number;
            distanceToEdgeMeters?: number | null;
            areaSqMeters: number | null;
            effectiveActive: boolean;
            blockedReason: string | null;
        }> = [];
        let nearestOutsideEdgeMeters: number | null = null;
        const normLocSource = String(params.locationSource || "").toUpperCase();
        const isManualConfirmedSource =
            normLocSource === "MANUAL_PIN" ||
            normLocSource === "MAP_PIN_SELECTED" ||
            normLocSource === "GOOGLE_PLACES" ||
            normLocSource === "ADDRESS_SEARCHED" ||
            normLocSource === "MANUAL_ENTRY" ||
            normLocSource === "MANUALLY_ENTERED";

        if (hasValidCoords && prisma.serviceArea?.findMany) {
            try {
                const candidateAreas = await prisma.serviceArea.findMany({
                    where: {
                        OR: [
                            { geometryType: { not: "NONE" } },
                            { boundaries: { not: null } },
                        ],
                    } as any,
                    include: {
                        cityTown: true,
                        locality: true,
                        district: { include: { cityTowns: true, serviceAreas: true } },
                    },
                });

                for (const area of candidateAreas) {
                    const match = evaluateAreaBoundaryMatch(lat!, lng!, area);
                    if (match.matched && match.matchType !== "NONE") {
                        const distObj = area.district;
                        const sRec = distObj?.state ? stateActiveMap.get(distObj.state.toLowerCase()) : null;
                        const sActive = sRec ? sRec.isActive : true;
                        const { effectiveActive, blockedReason } = computeEffectiveHierarchyForArea(
                            area,
                            distObj,
                            sActive,
                            distObj?.cityTowns || [],
                            [],
                            isDeliveryRole
                        );
                        geoMatches.push({
                            area,
                            matchType: match.matchType,
                            distanceMeters: match.distanceMeters ?? 0,
                            distanceToEdgeMeters: match.distanceToEdgeMeters ?? null,
                            areaSqMeters: match.areaSqMeters,
                            effectiveActive,
                            blockedReason,
                        });
                    } else if (typeof match.distanceToEdgeMeters === "number" && Number.isFinite(match.distanceToEdgeMeters)) {
                        nearestOutsideEdgeMeters =
                            nearestOutsideEdgeMeters === null
                                ? match.distanceToEdgeMeters
                                : Math.min(nearestOutsideEdgeMeters, match.distanceToEdgeMeters);
                    }
                }
            } catch {
                // Fallback for minimal Prisma mocks that don't support complex OR filters
                try {
                    const fallbackAreas = await prisma.serviceArea.findMany({
                        where: { boundaries: { not: null } } as any,
                        include: {
                            cityTown: true,
                            district: { include: { cityTowns: true, serviceAreas: true } },
                        },
                    });
                    for (const area of fallbackAreas) {
                        const match = evaluateAreaBoundaryMatch(lat!, lng!, area);
                        if (match.matched && match.matchType !== "NONE") {
                            const distObj = area.district;
                            const sRec = distObj?.state ? stateActiveMap.get(distObj.state.toLowerCase()) : null;
                            const sActive = sRec ? sRec.isActive : true;
                            const { effectiveActive, blockedReason } = computeEffectiveHierarchyForArea(
                                area,
                                distObj,
                                sActive,
                                distObj?.cityTowns || [],
                                [],
                                isDeliveryRole
                            );
                            geoMatches.push({
                                area,
                                matchType: match.matchType,
                                distanceMeters: match.distanceMeters ?? 0,
                                distanceToEdgeMeters: match.distanceToEdgeMeters ?? null,
                                areaSqMeters: match.areaSqMeters,
                                effectiveActive,
                                blockedReason,
                            });
                        } else if (typeof match.distanceToEdgeMeters === "number" && Number.isFinite(match.distanceToEdgeMeters)) {
                            nearestOutsideEdgeMeters =
                                nearestOutsideEdgeMeters === null
                                    ? match.distanceToEdgeMeters
                                    : Math.min(nearestOutsideEdgeMeters, match.distanceToEdgeMeters);
                        }
                    }
                } catch {
                    // Ignore if prisma mock lacks serviceArea.findMany
                }
            }
        }

        const rankedGeoMatches = rankOverlappingGeoMatches(geoMatches);
        const winningGeoMatch = rankedGeoMatches[0] || null;

        // Boundary uncertainty / poor GPS accuracy guard (never overrides explicit manual pin or place selection)
        if (hasValidCoords && !isManualConfirmedSource && accuracyMeters !== null) {
            const tooInaccurateNoMatch =
                !winningGeoMatch && accuracyMeters > 1000 && !params.serviceAreaId && !params.localityId;
            const outsideNearBoundary =
                !winningGeoMatch &&
                accuracyMeters > 30 &&
                nearestOutsideEdgeMeters !== null &&
                nearestOutsideEdgeMeters <= Math.min(accuracyMeters, 150);
            const insideNearBoundary =
                Boolean(winningGeoMatch) &&
                accuracyMeters > 30 &&
                typeof winningGeoMatch?.distanceToEdgeMeters === "number" &&
                winningGeoMatch.distanceToEdgeMeters <= Math.min(accuracyMeters, 75) &&
                accuracyMeters >= winningGeoMatch.distanceToEdgeMeters * 2 &&
                !rankedGeoMatches.some(
                    (m) =>
                        typeof m.distanceToEdgeMeters === "number" &&
                        m.distanceToEdgeMeters > accuracyMeters &&
                        m.effectiveActive === winningGeoMatch!.effectiveActive
                );

            if (tooInaccurateNoMatch || outsideNearBoundary || insideNearBoundary) {
                const boundaryDist = winningGeoMatch?.distanceToEdgeMeters ?? nearestOutsideEdgeMeters;
                return {
                    status: "LOCATION_VERIFICATION_REQUIRED",
                    availabilityStatus: "LOCATION_VERIFICATION_REQUIRED",
                    serviceable: false,
                    isServiceable: false,
                    reason: tooInaccurateNoMatch ? "LOW_GPS_ACCURACY" : "BOUNDARY_UNCERTAINTY",
                    detailStatus: "LOCATION_UNRESOLVED",
                    inheritedStatus: "LOCATION_UNRESOLVED",
                    coordinates: { lat: lat!, lng: lng! },
                    resolvedAddress: rawFormattedAddress
                        ? {
                              state: rawState || undefined,
                              district: rawDistrict || undefined,
                              city: rawCity || undefined,
                              locality: params.locality || undefined,
                              sublocality: rawSublocality || undefined,
                              neighbourhood: rawNeighbourhood || undefined,
                              pincode: postalCode || undefined,
                              formattedAddress: rawFormattedAddress,
                          }
                        : null,
                    latitude: lat,
                    longitude: lng,
                    configurationVersion,
                    message: tooInaccurateNoMatch
                        ? `GPS accuracy (${accuracyMeters}m) is too coarse to verify delivery eligibility. Please retry GPS or place your pin on the map.`
                        : `Your GPS fix (${accuracyMeters}m accuracy) falls near a service-area boundary${boundaryDist !== null && boundaryDist !== undefined ? ` (~${Math.round(boundaryDist)}m)` : ""}. Please confirm your exact pin on the map.`,
                    allowCustomerBrowsing: false,
                    allowCustomerOrdering: false,
                    allowSellerRegistration: false,
                    allowShopCreation: false,
                    deliveryEnabled: false,
                    availableStates: activeStates,
                    availableDistricts: activeDistricts,
                };
            }
        }

        // 2. Google Reverse Geocoding Enrichment when coordinates exist and address details are missing
        let geocodeFailedWithNoFallback = false;
        if (hasValidCoords && (!rawDistrict || !rawCity || !rawServiceArea || !postalCode || !rawFormattedAddress)) {
            try {
                const geo = await ServiceabilityService.resolveCoordinates(lat!, lng!);
                evalState.geocodeStatus = geo.geocodeStatus || null;
                if (geo.geocodeStatus === "OK") {
                    rawState = rawState || geo.state || "";
                    rawDistrict = rawDistrict || geo.district || "";
                    rawCity = rawCity || geo.city || "";
                    rawNeighbourhood = rawNeighbourhood || geo.neighbourhood || geo.area || "";
                    rawSublocality = rawSublocality || geo.sublocality || "";
                    rawServiceArea = rawServiceArea || geo.serviceArea || geo.area || geo.sublocality || "";
                    rawRoad = rawRoad || geo.street || geo.nearestRoadName || "";
                    rawFormattedAddress = rawFormattedAddress || geo.formattedAddress || "";
                    rawPlaceId = rawPlaceId || geo.placeId || "";
                    postalCode = postalCode || geo.postalCode || "";
                    pushCandidate(geo.serviceArea);
                    pushCandidate(geo.neighbourhood);
                    pushCandidate(geo.area);
                    pushCandidate(geo.sublocality);
                    pushCandidate(geo.locality);
                    for (const c of geo.candidateAreas || []) pushCandidate(c);
                } else if (!winningGeoMatch && !hasStructuredText) {
                    geocodeFailedWithNoFallback = true;
                }
            } catch {
                evalState.geocodeStatus = "ERROR";
                if (!winningGeoMatch && !hasStructuredText) {
                    geocodeFailedWithNoFallback = true;
                }
            }
        } else if (!hasValidCoords) {
            evalState.geocodeStatus = rawPlaceId ? "PLACE_ID" : "NOT_REQUIRED";
        } else {
            evalState.geocodeStatus = "SKIPPED_COMPLETE_INPUT";
        }

        if (geocodeFailedWithNoFallback && !winningGeoMatch) {
            return {
                status: "LOCATION_VERIFICATION_REQUIRED",
                availabilityStatus: "LOCATION_VERIFICATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "LOCATION_VERIFICATION_REQUIRED",
                detailStatus: "LOCATION_UNRESOLVED",
                inheritedStatus: "LOCATION_UNRESOLVED",
                coordinates: hasValidCoords ? { lat: lat!, lng: lng! } : null,
                resolvedAddress: null,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: "Unable to verify exact location from GPS coordinates. Please adjust your map pin or search your area.",
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // 3. Resolve District, Town, Locality, ServiceArea hierarchy
        let district: any = null;
        let preMatchedTown: any = null;
        let preMatchedLocality: any = null;
        let preMatchedArea: any = null;
        let boundaryMatchType: "POLYGON" | "CIRCLE" | "NONE" = "NONE";

        if (winningGeoMatch) {
            preMatchedArea = winningGeoMatch.area;
            boundaryMatchType = winningGeoMatch.matchType;
            district = winningGeoMatch.area.district || null;
            preMatchedTown = winningGeoMatch.area.cityTown || null;
            preMatchedLocality = winningGeoMatch.area.locality || null;
        }

        // Direct ID resolution when coordinates didn't already resolve a polygon
        if (!district && params.districtId) {
            district = await prisma.city.findUnique({
                where: { id: params.districtId },
                include: { cityTowns: true, serviceAreas: true },
            });
        }
        if (!district && params.townId && prisma.cityTown?.findUnique) {
            const townRec = await prisma.cityTown.findUnique({
                where: { id: params.townId },
                include: { district: { include: { cityTowns: true, serviceAreas: true } } },
            });
            if (townRec?.district) {
                district = townRec.district;
                preMatchedTown = townRec;
            }
        }
        if (!district && params.localityId && (prisma as any).locality?.findUnique) {
            try {
                const locRec = await (prisma as any).locality.findUnique({
                    where: { id: params.localityId },
                    include: { cityTown: true, district: { include: { cityTowns: true, serviceAreas: true } } },
                });
                if (locRec?.district) {
                    district = locRec.district;
                    preMatchedLocality = locRec;
                    if (locRec.cityTown) preMatchedTown = locRec.cityTown;
                }
            } catch {
                // Ignore in restricted prisma mock
            }
        }
        if (!district && params.serviceAreaId && prisma.serviceArea?.findUnique) {
            const areaRec = await prisma.serviceArea.findUnique({
                where: { id: params.serviceAreaId },
                include: {
                    cityTown: true,
                    district: { include: { cityTowns: true, serviceAreas: true } },
                },
            });
            if (areaRec?.district) {
                district = areaRec.district;
                preMatchedArea = areaRec;
                if (areaRec.cityTown) preMatchedTown = areaRec.cityTown;
            }
        }

        if (district && !rawState) {
            rawState = district.state;
        }

        // Check PIN / District / Town / Area in DB if district still unresolved
        // Note: When coordinates WERE provided and NO polygon matched, we still resolve the District/Town/Locality
        // so we can distinguish DISABLED (known disabled district/town/locality) vs UNCONFIGURED (e.g. Vivekananda Nagar)!
        if (!district && postalCode && !rawServiceArea && prisma.serviceArea?.findMany) {
            try {
                const pinAreas = await prisma.serviceArea.findMany({
                    where: { postalCodes: { has: postalCode } },
                    include: {
                        cityTown: true,
                        district: { include: { cityTowns: true, serviceAreas: true } },
                    },
                });
                if (pinAreas.length > 0) {
                    const pinHasSpatialArea = pinAreas.some((a: any) => areaHasSpatialGeometry(a));
                    const allowPinFallback = !hasValidCoords || !pinHasSpatialArea;
                    const { area: bestPinArea } = selectLegacyTextMatchingArea(pinAreas, {
                        areaName: rawServiceArea,
                        postalCode,
                        cityTowns: pinAreas.map((p: any) => p.cityTown).filter(Boolean),
                        isDeliveryRole,
                        allowPostalFallback: allowPinFallback,
                    });
                    const chosenArea = bestPinArea || (allowPinFallback ? pinAreas[0] : null);
                    if (chosenArea?.district) {
                        district = chosenArea.district;
                        if (!hasValidCoords || !pinHasSpatialArea) {
                            preMatchedArea = chosenArea;
                        }
                        if (!preMatchedTown && chosenArea.cityTown) preMatchedTown = chosenArea.cityTown;
                        if (!rawState) rawState = district.state;
                    } else if (pinAreas[0]?.district) {
                        district = pinAreas[0].district;
                        if (!rawState) rawState = district.state;
                    }
                }
            } catch {
                // Ignore in mock prisma
            }
        }

        // When locality + postalCode are passed (e.g. "Vijayanagar" + "570017"), check matching ServiceArea BEFORE generic district aliases
        if (!district && rawServiceArea && prisma.serviceArea?.findMany) {
            try {
                const areaMatches = await prisma.serviceArea.findMany({
                    where: { name: { equals: rawServiceArea, mode: "insensitive" } },
                    include: {
                        cityTown: true,
                        district: { include: { cityTowns: true, serviceAreas: true } },
                    },
                });
                if (areaMatches.length > 0) {
                    const { area: bestNamed } = selectLegacyTextMatchingArea(areaMatches, {
                        areaName: rawServiceArea,
                        postalCode,
                        isDeliveryRole,
                        allowPostalFallback: false,
                    });
                    const chosen = bestNamed || areaMatches[0];
                    if (chosen?.district) {
                        district = chosen.district;
                        if (!hasValidCoords || !areaHasSpatialGeometry(chosen)) {
                            preMatchedArea = chosen;
                        }
                        if (!preMatchedTown && chosen.cityTown) preMatchedTown = chosen.cityTown;
                        if (!rawState) rawState = district.state;
                    }
                }
            } catch {
                // Ignore in restricted mock prisma
            }
        }

        // Lookup by District name (skip raw Division strings in favor of rawCity when division contains multiple districts)
        const rawDistrictOrCity = rawDistrict || rawCity;
        if (!district && rawDistrictOrCity) {
            const isDivisionName = /\s+division$/i.test(rawDistrict);
            const candidateDistrictTerms = (
                isDivisionName && rawCity
                    ? [rawCity, rawTown, rawDistrict]
                    : [rawDistrict, rawCity, rawTown]
            ).filter(Boolean);
            for (const term of candidateDistrictTerms) {
                const normalizedTerm = normalizeDistrictName(term, rawCity || rawTown);
                const stripped = term.replace(/\s+(district|dist\.?|taluk|taluka|city)$/i, "").trim();
                const districtQueryConditions: any[] = [
                    { name: { equals: normalizedTerm, mode: "insensitive" } },
                    { displayName: { equals: normalizedTerm, mode: "insensitive" } },
                    { name: { equals: term, mode: "insensitive" } },
                    { displayName: { equals: term, mode: "insensitive" } },
                ];
                if (stripped && stripped !== term && stripped !== normalizedTerm && !/\s+division$/i.test(term)) {
                    districtQueryConditions.push(
                        { name: { equals: stripped, mode: "insensitive" } },
                        { displayName: { equals: stripped, mode: "insensitive" } }
                    );
                }
                if (rawState) {
                    district = await prisma.city.findFirst({
                        where: { state: { equals: rawState, mode: "insensitive" }, OR: districtQueryConditions },
                        include: { cityTowns: true, serviceAreas: true },
                    });
                }
                if (!district) {
                    district = await prisma.city.findFirst({
                        where: { OR: districtQueryConditions },
                        include: { cityTowns: true, serviceAreas: true },
                    });
                }
                if (district) break;
            }
        }

        // Lookup by Town (CityTown)
        if (!district && prisma.cityTown?.findFirst) {
            const townTerms = [rawTown, rawCity, rawDistrict].filter(Boolean);
            for (const tTerm of townTerms) {
                try {
                    const townRec = await prisma.cityTown.findFirst({
                        where: {
                            OR: [
                                { name: { equals: tTerm, mode: "insensitive" } },
                                { displayName: { equals: tTerm, mode: "insensitive" } },
                            ],
                        },
                        include: { district: { include: { cityTowns: true, serviceAreas: true } } },
                    });
                    if (townRec?.district) {
                        district = townRec.district;
                        preMatchedTown = preMatchedTown || townRec;
                        if (!rawState) rawState = district.state;
                        break;
                    }
                } catch {
                    // Ignore in mock prisma
                }
            }
        }

        // Fuzzy lookup across DB districts / towns / non-polygon areas
        if (!district && prisma.city?.findMany && (rawDistrict || rawCity || rawTown || rawServiceArea)) {
            try {
                const allDistricts = await prisma.city.findMany({
                    include: { cityTowns: true, serviceAreas: true },
                });
                const termsToCheck = [rawDistrict, rawCity, rawTown, rawServiceArea].filter(Boolean);
                for (const cand of allDistricts) {
                    if (termsToCheck.some((t) => areLocationNamesSimilar(cand.name, t) || areLocationNamesSimilar(cand.displayName, t))) {
                        district = cand;
                        break;
                    }
                    const matchingTown = (cand.cityTowns || []).find((t: any) =>
                        termsToCheck.some((term) => areLocationNamesSimilar(t.name, term) || areLocationNamesSimilar(t.displayName, term))
                    );
                    if (matchingTown) {
                        district = cand;
                        preMatchedTown = preMatchedTown || matchingTown;
                        break;
                    }
                    const matchingArea = (cand.serviceAreas || []).find((a: any) =>
                        termsToCheck.some((term) => areLocationNamesSimilar(a.name, term))
                    );
                    if (matchingArea) {
                        district = cand;
                        if (!hasValidCoords || !areaHasSpatialGeometry(matchingArea)) {
                            preMatchedArea = preMatchedArea || matchingArea;
                        }
                        break;
                    }
                }
            } catch {
                // Ignore
            }
        }

        const resolvedAddressObj = {
            formattedAddress: rawFormattedAddress || undefined,
            road: rawRoad || undefined,
            locality: rawServiceArea || undefined,
            city: rawCity || rawTown || undefined,
            town: rawTown || undefined,
            district: district ? district.displayName || district.name : normalizeDistrictName(rawDistrict) || rawDistrict || undefined,
            state: district?.state || rawState || undefined,
            pincode: postalCode || undefined,
            placeId: rawPlaceId || undefined,
        };

        const coordsObj = hasValidCoords ? { lat: lat!, lng: lng! } : null;

        // Helper to record unknown/unconfigured request safely
        const maybeRecordUnknown = async (
            classification: "UNCONFIGURED" | "DISABLED",
            stateName: string,
            districtName?: string
        ) => {
            if (params.recordUnknown === false || role === "ADMIN" || classification !== "UNCONFIGURED") {
                return { recorded: false, id: null };
            }
            try {
                const rec = await LocationRequestService.recordLocationRequest({
                    requestType: role === "SELLER" ? "SELLER" : role === "DELIVERY" ? "DELIVERY" : "CUSTOMER",
                    source: params.source || (role === "SELLER" ? "SELLER_WEB" : role === "DELIVERY" ? "DELIVERY_WEB" : "CUSTOMER_WEB"),
                    classification: "UNCONFIGURED",
                    customerId: params.customerId,
                    sellerId: params.sellerId,
                    state: stateName || "Unknown",
                    district: districtName || normalizeDistrictName(rawDistrict) || rawCity || undefined,
                    city: rawCity || rawTown || districtName || undefined,
                    locality: rawServiceArea || undefined,
                    road: rawRoad || undefined,
                    address: rawFormattedAddress || undefined,
                    postalCode: postalCode || undefined,
                    placeId: rawPlaceId || undefined,
                    latitude: lat ?? null,
                    longitude: lng ?? null,
                });
                return { recorded: Boolean(rec.request), id: rec.request?.id || null };
            } catch {
                return { recorded: false, id: null };
            }
        };

        // 4. Verify State Active Status
        const stateToVerify = rawState || district?.state || "";
        let stateRecord: any = null;
        if (stateToVerify) {
            stateRecord = stateActiveMap.get(stateToVerify.toLowerCase()) || null;
            if (!stateRecord) {
                try {
                    stateRecord = await prisma.state.findFirst({
                        where: { name: { equals: stateToVerify, mode: "insensitive" } },
                    });
                } catch {
                    stateRecord = null;
                }
            }
        }

        if (stateRecord && !stateRecord.isActive) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_STATE",
                detailStatus: "COMING_SOON",
                inheritedStatus: "DISABLED_BY_STATE",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                state: stateRecord.name || stateToVerify,
                district: district ? district.displayName || district.name : rawDistrictOrCity || undefined,
                districtId: district?.id,
                locality: rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                hierarchyStatus: {
                    stateActive: false,
                    districtActive: Boolean(district?.isActive),
                    townActive: preMatchedTown ? Boolean(preMatchedTown.isActive) : null,
                    localityActive: preMatchedLocality ? Boolean(preMatchedLocality.isActive) : null,
                    serviceAreaActive: preMatchedArea ? Boolean(preMatchedArea.isActive) : null,
                },
                configurationVersion,
                message: `AtlasBasket is currently paused in ${stateRecord.name || stateToVerify}. State operations are disabled.`,
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        if (!district && !rawDistrictOrCity && !rawTown && !rawServiceArea && !postalCode) {
            return {
                status: "LOCATION_REQUIRED",
                availabilityStatus: "LOCATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "DISTRICT_REQUIRED",
                detailStatus: "NOT_SERVICEABLE",
                inheritedStatus: "DISTRICT_REQUIRED",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                state: stateToVerify || undefined,
                configurationVersion,
                message: `Please specify a district, town, or locality to check serviceability.`,
                allowCustomerBrowsing: true,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        const stateDisplayName = district?.state || stateToVerify || "";
        const districtDisplayName = district
            ? district.displayName || district.name
            : normalizeDistrictName(rawDistrictOrCity) || rawDistrictOrCity || rawTown || rawServiceArea || postalCode || "Your Location";

        // District does not exist in DB -> UNCONFIGURED
        if (!district) {
            const unknownRec = await maybeRecordUnknown("UNCONFIGURED", stateDisplayName, districtDisplayName);
            return {
                status: "UNCONFIGURED",
                availabilityStatus: "UNCONFIGURED",
                serviceable: false,
                isServiceable: false,
                reason: "UNCONFIGURED_DISTRICT",
                detailStatus: "UNCONFIGURED",
                inheritedStatus: "NOT_CONFIGURED",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                state: stateDisplayName || undefined,
                district: districtDisplayName,
                town: rawTown || rawCity || undefined,
                locality: rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: null,
                unknownRequestRecorded: unknownRec.recorded,
                unknownRequestId: unknownRec.id,
                configurationVersion,
                message: `AtlasBasket is not yet configured for ${rawServiceArea ? `${rawServiceArea}, ` : ""}${districtDisplayName}${stateDisplayName ? `, ${stateDisplayName}` : ""}.`,
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        const cityTowns: any[] = district.cityTowns || [];
        const serviceAreas: any[] = district.serviceAreas || [];

        // Load localities for this district if model is present
        let localities: any[] = [];
        if ((prisma as any).locality?.findMany) {
            try {
                localities = await (prisma as any).locality.findMany({ where: { districtId: district.id } });
            } catch {
                localities = [];
            }
        }

        // 5. Evaluate Parent District Status (Disabled District blocks everything inside it)
        if (!district.isActive) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_DISTRICT",
                detailStatus: "DISTRICT_DISABLED",
                inheritedStatus: "DISABLED_BY_DISTRICT",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                town: preMatchedTown ? preMatchedTown.displayName || preMatchedTown.name : rawTown || undefined,
                locality: preMatchedArea?.name || rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                hierarchyStatus: {
                    stateActive: true,
                    districtActive: false,
                    townActive: preMatchedTown ? Boolean(preMatchedTown.isActive) : null,
                    localityActive: preMatchedLocality ? Boolean(preMatchedLocality.isActive) : null,
                    serviceAreaActive: preMatchedArea ? Boolean(preMatchedArea.isActive) : null,
                },
                configurationVersion,
                message: district.comingSoonMessage || `AtlasBasket is currently disabled in ${district.displayName || district.name}.`,
                comingSoonMessage: district.comingSoonMessage,
                launchAnnouncement: district.launchAnnouncement,
                customerNotice: district.customerNoticeMessage,
                sellerNotice: district.sellerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        if (district.maintenanceMode) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "MAINTENANCE",
                detailStatus: "MAINTENANCE",
                inheritedStatus: "MAINTENANCE",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: district.customerNoticeMessage || `Operations in ${district.displayName || district.name} are undergoing scheduled maintenance.`,
                comingSoonMessage: district.comingSoonMessage,
                customerNotice: district.customerNoticeMessage,
                sellerNotice: district.sellerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        if (district.launchStatus === "COMING_SOON" || district.launchStatus === "PLANNED") {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "COMING_SOON",
                detailStatus: "COMING_SOON",
                inheritedStatus: "COMING_SOON",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: district.comingSoonMessage || `AtlasBasket is coming soon to ${district.displayName || district.name}!`,
                comingSoonMessage: district.comingSoonMessage,
                launchAnnouncement: district.launchAnnouncement,
                customerNotice: district.customerNoticeMessage,
                sellerNotice: district.sellerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // Role-specific flags on District
        if (role === "SELLER" && (!district.isSellerEnabled || !district.allowSellerRegistration)) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "SELLER_DISABLED_BY_DISTRICT",
                detailStatus: "SELLER_UNAVAILABLE",
                inheritedStatus: "SELLER_DISABLED_BY_DISTRICT",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                configurationVersion,
                message: district.sellerNoticeMessage || `Seller operations are currently not enabled in ${district.displayName || district.name}.`,
                sellerNotice: district.sellerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: district.allowCustomerOrdering,
                allowSellerRegistration: false,
                allowShopCreation: district.allowShopCreation,
                deliveryEnabled: district.isDeliveryEnabled,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }
        if (role === "DELIVERY" && !district.isDeliveryEnabled) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "DELIVERY_DISABLED_BY_DISTRICT",
                detailStatus: "DISTRICT_DISABLED",
                inheritedStatus: "DISABLED_BY_DISTRICT",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                configurationVersion,
                message: `Delivery operations are currently not enabled in ${district.displayName || district.name}.`,
                comingSoonMessage: district.comingSoonMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: district.allowCustomerOrdering,
                allowSellerRegistration: district.allowSellerRegistration,
                allowShopCreation: district.allowShopCreation,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }
        if (role === "CUSTOMER" && !district.isCustomerEnabled) {
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "CUSTOMER_DISABLED_BY_DISTRICT",
                detailStatus: "CUSTOMER_UNAVAILABLE",
                inheritedStatus: "CUSTOMER_DISABLED_BY_DISTRICT",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                configurationVersion,
                message: district.customerNoticeMessage || `Customer operations are currently unavailable in ${district.displayName || district.name}.`,
                customerNotice: district.customerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: district.allowSellerRegistration,
                allowShopCreation: district.allowShopCreation,
                deliveryEnabled: district.isDeliveryEnabled,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // 6. Town Resolution
        let matchedTown: any = preMatchedTown ? cityTowns.find((t: any) => t.id === preMatchedTown.id) || preMatchedTown : null;
        if (!matchedTown && params.townId) {
            matchedTown = cityTowns.find((t: any) => t.id === params.townId) || null;
        }
        if (!matchedTown) {
            const townCandidates = [rawTown, rawCity].filter(Boolean);
            for (const cand of townCandidates) {
                matchedTown =
                    cityTowns.find(
                        (t: any) =>
                            t.name.toLowerCase() === cand.toLowerCase() ||
                            (t.displayName && t.displayName.toLowerCase() === cand.toLowerCase()) ||
                            areLocationNamesSimilar(t.name, cand) ||
                            areLocationNamesSimilar(t.displayName, cand)
                    ) || null;
                if (matchedTown) break;
            }
        }

        // 7. Locality & ServiceArea Resolution (Coordinate-First when coordinates exist!)
        let matchedArea: any = preMatchedArea ? serviceAreas.find((a: any) => a.id === preMatchedArea.id) || preMatchedArea : null;
        let matchedLocality: any = preMatchedLocality
            ? localities.find((l: any) => l.id === preMatchedLocality.id) || preMatchedLocality
            : null;

        // Check locality table by ID or name/alias (across primary serviceArea + sublocality/neighbourhood candidates)
        if (!matchedLocality && params.localityId) {
            matchedLocality = localities.find((l: any) => l.id === params.localityId) || null;
        }
        const localitySearchTerms = candidateAreasList.length > 0 ? candidateAreasList : (rawServiceArea ? [rawServiceArea] : []);
        if (!matchedLocality && localities.length > 0 && localitySearchTerms.length > 0) {
            for (const term of localitySearchTerms) {
                const normTarget = normalizeTextKey(term);
                matchedLocality =
                    localities.find(
                        (l: any) =>
                            l.normalizedName === normTarget ||
                            areLocationNamesSimilar(l.name, term) ||
                            (Array.isArray(l.aliases) && l.aliases.some((al: string) => areLocationNamesSimilar(al, term)))
                    ) || null;
                if (matchedLocality) break;
            }
        }

        const districtHasAnyGeometries = serviceAreas.some((a: any) => areaHasSpatialGeometry(a));

        if (!matchedArea) {
            if (hasValidCoords) {
                // Coordinates did NOT match any polygon/circle in step 1!
                // Check if any legacy boundary-less ServiceArea explicitly matches the primary area, sublocality, neighbourhood, or localityId (never by PIN alone when locality name differs!)
                const boundarylessAreas = serviceAreas.filter((a: any) => !areaHasSpatialGeometry(a));
                const areaTermsToCheck = candidateAreasList.length > 0 ? candidateAreasList : (rawServiceArea ? [rawServiceArea] : []);
                if (boundarylessAreas.length > 0 && (params.serviceAreaId || areaTermsToCheck.length > 0 || matchedLocality)) {
                    if (params.serviceAreaId || matchedLocality) {
                        const { area: idArea } = selectLegacyTextMatchingArea(boundarylessAreas, {
                            serviceAreaId: params.serviceAreaId,
                            localityId: matchedLocality?.id,
                            areaName: rawServiceArea || areaTermsToCheck[0],
                            postalCode,
                            matchedTownId: matchedTown?.id,
                            cityTowns,
                            localities,
                            isDeliveryRole,
                            allowPostalFallback: false,
                        });
                        if (idArea) matchedArea = idArea;
                    }
                    if (!matchedArea) {
                        for (const candAreaName of areaTermsToCheck) {
                            const { area: legacyArea } = selectLegacyTextMatchingArea(boundarylessAreas, {
                                localityId: matchedLocality?.id,
                                areaName: candAreaName,
                                postalCode,
                                matchedTownId: matchedTown?.id,
                                cityTowns,
                                localities,
                                isDeliveryRole,
                                allowPostalFallback: false,
                            });
                            if (legacyArea) {
                                matchedArea = legacyArea;
                                break;
                            }
                        }
                    }
                } else if (
                    boundarylessAreas.length > 0 &&
                    !rawServiceArea &&
                    postalCode &&
                    !serviceAreas.some(
                        (a: any) => areaHasSpatialGeometry(a) && Array.isArray(a.postalCodes) && a.postalCodes.includes(postalCode)
                    )
                ) {
                    // Pure legacy fallback when this PIN code has NO precise spatial polygon/circle and no conflicting locality name was supplied
                    const { area: pinArea } = selectLegacyTextMatchingArea(boundarylessAreas, {
                        postalCode,
                        matchedTownId: matchedTown?.id,
                        cityTowns,
                        localities,
                        isDeliveryRole,
                        allowPostalFallback: true,
                    });
                    if (pinArea) matchedArea = pinArea;
                }
            } else {
                // No coordinates supplied (manual / legacy ID / name / PIN lookup)
                const { area: textArea } = selectLegacyTextMatchingArea(serviceAreas, {
                    serviceAreaId: params.serviceAreaId,
                    localityId: matchedLocality?.id || params.localityId,
                    areaName: rawServiceArea,
                    postalCode,
                    matchedTownId: matchedTown?.id,
                    cityTowns,
                    localities,
                    isDeliveryRole,
                    allowPostalFallback: !rawServiceArea,
                });
                if (textArea) matchedArea = textArea;
            }
        }

        if (matchedArea?.cityTownId && !matchedTown) {
            matchedTown = cityTowns.find((t: any) => t.id === matchedArea.cityTownId) || null;
        }
        if (matchedArea?.localityId && !matchedLocality) {
            matchedLocality = localities.find((l: any) => l.id === matchedArea.localityId) || null;
        }

        // Build overlapping summaries for diagnostics
        const overlappingServiceAreas: MatchedServiceAreaSummary[] = rankedGeoMatches.map((m) => {
            const t = m.area.cityTown || (m.area.cityTownId ? cityTowns.find((ct: any) => ct.id === m.area.cityTownId) : null);
            const loc = m.area.locality || (m.area.localityId ? localities.find((l: any) => l.id === m.area.localityId) : null);
            return toMatchedSummary(m.area, district, t, loc, m.effectiveActive, m.matchType);
        });

        // 8. Check Town status (Rule: disabled town blocks everything inside it)
        if (matchedTown && !matchedTown.isActive) {
            const resolvedCityTownName = matchedTown.displayName || matchedTown.name;
            const matchedSummary = matchedArea
                ? toMatchedSummary(matchedArea, district, matchedTown, matchedLocality, false, boundaryMatchType)
                : null;
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_CITY",
                detailStatus: "TOWN_DISABLED",
                inheritedStatus: "DISABLED_BY_CITY",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                townId: matchedTown.id,
                localityId: matchedLocality?.id,
                serviceAreaId: matchedArea?.id,
                state: district.state,
                district: district.displayName || district.name,
                city: resolvedCityTownName,
                town: resolvedCityTownName,
                serviceArea: matchedArea?.name || rawServiceArea || undefined,
                locality: matchedLocality?.displayName || matchedLocality?.name || matchedArea?.name || rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: matchedSummary,
                overlappingServiceAreas,
                hierarchyStatus: {
                    stateActive: true,
                    districtActive: true,
                    townActive: false,
                    localityActive: matchedLocality ? Boolean(matchedLocality.isActive) : null,
                    serviceAreaActive: matchedArea ? Boolean(matchedArea.isActive) : null,
                },
                configurationVersion,
                message: `Service is currently suspended in ${resolvedCityTownName}.`,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // 9. Check Locality status (Rule: disabled locality blocks all service areas inside it)
        if (matchedLocality && !matchedLocality.isActive) {
            const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
            const locName = matchedLocality.displayName || matchedLocality.name;
            const matchedSummary = matchedArea
                ? toMatchedSummary(matchedArea, district, matchedTown, matchedLocality, false, boundaryMatchType)
                : null;
            return {
                status: "DISABLED",
                availabilityStatus: "DISABLED",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_LOCALITY",
                detailStatus: "LOCALITY_DISABLED",
                inheritedStatus: "DISABLED_BY_LOCALITY",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                townId: matchedTown?.id || matchedLocality.cityTownId || undefined,
                localityId: matchedLocality.id,
                serviceAreaId: matchedArea?.id,
                state: district.state,
                district: district.displayName || district.name,
                city: resolvedTownName || district.displayName || district.name,
                town: resolvedTownName,
                serviceArea: matchedArea?.name || locName,
                locality: locName,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: matchedSummary,
                overlappingServiceAreas,
                hierarchyStatus: {
                    stateActive: true,
                    districtActive: true,
                    townActive: matchedTown ? Boolean(matchedTown.isActive) : true,
                    localityActive: false,
                    serviceAreaActive: matchedArea ? Boolean(matchedArea.isActive) : null,
                },
                configurationVersion,
                message: `Service is currently disabled in ${locName}.`,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // 10. Check Matched Geographic Service Area status
        if (matchedArea) {
            const areaBlocked = !matchedArea.isActive || (isDeliveryRole && !matchedArea.deliveryEligible);
            const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
            const matchedSummary = toMatchedSummary(
                matchedArea,
                district,
                matchedTown,
                matchedLocality,
                !areaBlocked,
                boundaryMatchType
            );

            if (areaBlocked) {
                return {
                    status: "DISABLED",
                    availabilityStatus: "DISABLED",
                    serviceable: false,
                    isServiceable: false,
                    reason: !matchedArea.isActive ? "DISABLED_BY_SERVICE_AREA" : "DELIVERY_DISABLED_BY_SERVICE_AREA",
                    detailStatus: "SERVICE_AREA_DISABLED",
                    inheritedStatus: "DISABLED_BY_SERVICE_AREA",
                    coordinates: coordsObj,
                    resolvedAddress: resolvedAddressObj,
                    districtId: district.id,
                    townId: matchedTown?.id || matchedArea.cityTownId || undefined,
                    localityId: matchedLocality?.id || matchedArea.localityId || undefined,
                    serviceAreaId: matchedArea.id,
                    state: district.state,
                    district: district.displayName || district.name,
                    city: resolvedTownName || district.displayName || district.name,
                    town: resolvedTownName,
                    serviceArea: matchedArea.name,
                    locality: matchedLocality?.displayName || matchedLocality?.name || matchedArea.name,
                    postalCode: postalCode || undefined,
                    pincode: postalCode || undefined,
                    latitude: lat,
                    longitude: lng,
                    matchedServiceArea: matchedSummary,
                    overlappingServiceAreas,
                    hierarchyStatus: {
                        stateActive: true,
                        districtActive: true,
                        townActive: matchedTown ? Boolean(matchedTown.isActive) : true,
                        localityActive: matchedLocality ? Boolean(matchedLocality.isActive) : true,
                        serviceAreaActive: false,
                    },
                    configurationVersion,
                    message: `Service is currently unavailable in ${matchedArea.name}.`,
                    allowCustomerBrowsing: district.allowCustomerBrowsing,
                    allowCustomerOrdering: false,
                    allowSellerRegistration: false,
                    allowShopCreation: false,
                    deliveryEnabled: false,
                    availableStates: activeStates,
                    availableDistricts: activeDistricts,
                };
            }

            // All hierarchy levels + Geographic Service Area are enabled!
            const resolvedCityName = resolvedTownName || district.displayName || district.name;
            return {
                status: "AVAILABLE",
                availabilityStatus: "AVAILABLE",
                serviceable: true,
                isServiceable: true,
                reason: "ENABLED",
                detailStatus: "AVAILABLE",
                inheritedStatus: "ENABLED",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                townId: matchedTown?.id,
                localityId: matchedLocality?.id || matchedArea.localityId || undefined,
                serviceAreaId: matchedArea.id,
                state: district.state,
                district: district.displayName || district.name,
                city: resolvedCityName,
                town: resolvedTownName,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                serviceArea: matchedArea.name,
                locality: matchedLocality?.displayName || matchedLocality?.name || matchedArea.name,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: matchedSummary,
                overlappingServiceAreas,
                hierarchyStatus: {
                    stateActive: true,
                    districtActive: true,
                    townActive: matchedTown ? Boolean(matchedTown.isActive) : true,
                    localityActive: matchedLocality ? Boolean(matchedLocality.isActive) : true,
                    serviceAreaActive: true,
                },
                configurationVersion,
                message: `Delivery is active in ${matchedArea.name}, ${district.state}.`,
                comingSoonMessage: district.comingSoonMessage,
                launchAnnouncement: district.launchAnnouncement,
                customerNotice: district.customerNoticeMessage,
                sellerNotice: district.sellerNoticeMessage,
                allowCustomerBrowsing: district.allowCustomerBrowsing,
                allowCustomerOrdering: district.allowCustomerOrdering,
                allowSellerRegistration: district.allowSellerRegistration,
                allowShopCreation: district.allowShopCreation,
                deliveryEnabled: district.isDeliveryEnabled,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // 11. No Geographic Service Area matched!
        // Distinguish:
        // (a) Caller passed coordinates or a specific locality/serviceArea/PIN that did NOT match any configured ServiceArea -> UNCONFIGURED!
        // (b) Caller selected a whole District/Town (no coordinates, no locality/serviceArea, no PIN) in Admin/Town-level selector -> evaluate Town/District coverage.
        const hasSpecificPointOrLocality = Boolean(hasValidCoords || rawServiceArea || params.serviceAreaId || params.localityId || postalCode);

        if (hasSpecificPointOrLocality) {
            const unknownRec = await maybeRecordUnknown("UNCONFIGURED", district.state, district.displayName || district.name);
            const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
            const locLabel = rawServiceArea || postalCode || "selected coordinates";
            return {
                status: "UNCONFIGURED",
                availabilityStatus: "UNCONFIGURED",
                serviceable: false,
                isServiceable: false,
                reason: hasValidCoords && districtHasAnyGeometries ? "OUTSIDE_SERVICE_AREA" : "UNCONFIGURED_LOCALITY",
                detailStatus: "UNCONFIGURED",
                inheritedStatus: "NOT_CONFIGURED",
                coordinates: coordsObj,
                resolvedAddress: resolvedAddressObj,
                districtId: district.id,
                townId: matchedTown?.id,
                localityId: matchedLocality?.id,
                state: district.state,
                district: district.displayName || district.name,
                city: resolvedTownName || rawCity || district.displayName || district.name,
                town: resolvedTownName,
                locality: rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                pincode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: null,
                overlappingServiceAreas: [],
                hierarchyStatus: {
                    stateActive: true,
                    districtActive: true,
                    townActive: matchedTown ? Boolean(matchedTown.isActive) : null,
                    localityActive: matchedLocality ? Boolean(matchedLocality.isActive) : null,
                    serviceAreaActive: null,
                },
                unknownRequestRecorded: unknownRec.recorded,
                unknownRequestId: unknownRec.id,
                configurationVersion,
                message: `No service area is configured yet for ${locLabel} in ${district.displayName || district.name}.`,
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // Town-level or District-level check (no coordinates, no locality, no PIN)
        if (matchedTown) {
            const townAreas = serviceAreas.filter((a: any) => a.cityTownId === matchedTown.id);
            const resolvedTownName = matchedTown.displayName || matchedTown.name;
            if (townAreas.length > 0 && townAreas.every((a: any) => !a.isActive)) {
                return {
                    status: "DISABLED",
                    availabilityStatus: "DISABLED",
                    serviceable: false,
                    isServiceable: false,
                    reason: "ALL_TOWN_LOCALITIES_DISABLED",
                    detailStatus: "SERVICE_AREA_DISABLED",
                    inheritedStatus: "DISABLED_BY_SERVICE_AREA",
                    coordinates: null,
                    resolvedAddress: resolvedAddressObj,
                    districtId: district.id,
                    townId: matchedTown.id,
                    state: district.state,
                    district: district.displayName || district.name,
                    city: resolvedTownName,
                    town: resolvedTownName,
                    configurationVersion,
                    message: `All service areas in ${resolvedTownName} are currently paused.`,
                    allowCustomerBrowsing: district.allowCustomerBrowsing,
                    allowCustomerOrdering: false,
                    allowSellerRegistration: false,
                    allowShopCreation: false,
                    deliveryEnabled: false,
                    availableStates: activeStates,
                    availableDistricts: activeDistricts,
                };
            }
        }

        // District-only / Town-only active selection
        const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
        const resolvedCityName = resolvedTownName || district.displayName || district.name;
        return {
            status: "AVAILABLE",
            availabilityStatus: "AVAILABLE",
            serviceable: true,
            isServiceable: true,
            reason: "ENABLED",
            detailStatus: "AVAILABLE",
            inheritedStatus: "ENABLED",
            coordinates: null,
            resolvedAddress: resolvedAddressObj,
            districtId: district.id,
            townId: matchedTown?.id,
            state: district.state,
            district: district.displayName || district.name,
            city: resolvedCityName,
            town: resolvedTownName,
            matchedServiceArea: null,
            overlappingServiceAreas: [],
            hierarchyStatus: {
                stateActive: true,
                districtActive: true,
                townActive: matchedTown ? Boolean(matchedTown.isActive) : true,
                localityActive: null,
                serviceAreaActive: null,
            },
            configurationVersion,
            message: `Service is active in ${resolvedCityName}, ${district.state}.`,
            comingSoonMessage: district.comingSoonMessage,
            launchAnnouncement: district.launchAnnouncement,
            customerNotice: district.customerNoticeMessage,
            sellerNotice: district.sellerNoticeMessage,
            allowCustomerBrowsing: district.allowCustomerBrowsing,
            allowCustomerOrdering: district.allowCustomerOrdering,
            allowSellerRegistration: district.allowSellerRegistration,
            allowShopCreation: district.allowShopCreation,
            deliveryEnabled: district.isDeliveryEnabled,
            availableStates: activeStates,
            availableDistricts: activeDistricts,
        };
    }

    static computeDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
        return computeDistanceMeters(lat1, lng1, lat2, lng2);
    }

    static evaluateGeocodeCandidate(
        result: any,
        targetLat: number,
        targetLng: number,
        index: number
    ): EvaluatedGeocodeCandidate {
        let score = 0;
        const reasons: string[] = [];

        const locType = result.geometry?.location_type || "APPROXIMATE";
        if (locType === "ROOFTOP") {
            score += 40;
            reasons.push("ROOFTOP location_type (+40)");
        } else if (locType === "RANGE_INTERPOLATED") {
            score += 30;
            reasons.push("RANGE_INTERPOLATED location_type (+30)");
        } else if (locType === "GEOMETRIC_CENTER") {
            score += 15;
            reasons.push("GEOMETRIC_CENTER location_type (+15)");
        } else if (locType === "APPROXIMATE") {
            score += 5;
            reasons.push("APPROXIMATE location_type (+5)");
        }

        const candLat = result.geometry?.location?.lat;
        const candLng = result.geometry?.location?.lng;
        let distanceMeters = 0;
        if (typeof candLat === "number" && typeof candLng === "number") {
            distanceMeters = ServiceabilityService.computeDistanceMeters(targetLat, targetLng, candLat, candLng);
            if (distanceMeters <= 30) {
                score += 35;
                reasons.push(`Proximity ${distanceMeters}m <= 30m (+35)`);
            } else if (distanceMeters <= 75) {
                score += 25;
                reasons.push(`Proximity ${distanceMeters}m <= 75m (+25)`);
            } else if (distanceMeters <= 200) {
                score += 15;
                reasons.push(`Proximity ${distanceMeters}m <= 200m (+15)`);
            } else if (distanceMeters <= 500) {
                score += 5;
                reasons.push(`Proximity ${distanceMeters}m <= 500m (+5)`);
            } else if (distanceMeters > 5000) {
                score -= 40;
                reasons.push(`Far distance ${distanceMeters}m > 5000m (-40)`);
            } else if (distanceMeters > 2000) {
                score -= 20;
                reasons.push(`Far distance ${distanceMeters}m > 2000m (-20)`);
            }
        }

        const types: string[] = result.types || [];
        if (types.includes("street_address")) {
            score += 35;
            reasons.push("Type street_address (+35)");
        }
        if (types.includes("premise") || types.includes("subpremise")) {
            score += 25;
            reasons.push("Type premise/subpremise (+25)");
        }
        if (types.includes("route")) {
            score += 25;
            reasons.push("Type route (+25)");
        }
        if (types.includes("point_of_interest") || types.includes("establishment")) {
            const poiBonus = distanceMeters <= 30 ? 20 : 5;
            score += poiBonus;
            reasons.push(`Type POI/establishment (+${poiBonus})`);
        }
        if (types.includes("neighborhood") || types.includes("sublocality_level_2")) {
            score += 20;
            reasons.push("Type specific neighborhood/sublocality_2 (+20)");
        }
        if (types.includes("plus_code")) {
            score -= 50;
            reasons.push("Plus code penalty (-50)");
        }

        const isBroadPolygon = types.every((t) =>
            [
                "sublocality",
                "sublocality_level_1",
                "locality",
                "administrative_area_level_2",
                "administrative_area_level_1",
                "country",
                "political",
            ].includes(t)
        );
        if (isBroadPolygon && !types.includes("street_address") && !types.includes("route")) {
            score -= 20;
            reasons.push("Broad polygon without street level detail (-20)");
        }

        let hasRoute = false;
        let hasDoorOrPremise = false;
        let hasNeighborhood = false;
        let extractedNeighborhood: string | undefined;
        let extractedRoute: string | undefined;
        let extractedPostal: string | undefined;
        let extractedLocality: string | undefined;
        let extractedDistrict: string | undefined;
        let extractedState: string | undefined;

        for (const comp of result.address_components || []) {
            const cTypes: string[] = comp.types || [];
            if (cTypes.includes("route")) {
                hasRoute = true;
                extractedRoute = comp.long_name;
            }
            if (cTypes.includes("street_number") || cTypes.includes("subpremise") || cTypes.includes("premise")) {
                hasDoorOrPremise = true;
            }
            if (cTypes.includes("neighborhood") || cTypes.includes("sublocality_level_2")) {
                hasNeighborhood = true;
                if (!extractedNeighborhood) extractedNeighborhood = comp.long_name;
            } else if (cTypes.includes("sublocality_level_1") || cTypes.includes("sublocality")) {
                if (!extractedNeighborhood) extractedNeighborhood = comp.long_name;
            }
            if (cTypes.includes("postal_code")) extractedPostal = comp.long_name;
            if (cTypes.includes("locality")) extractedLocality = comp.long_name;
            if (cTypes.includes("administrative_area_level_2")) extractedDistrict = comp.long_name;
            if (cTypes.includes("administrative_area_level_1")) extractedState = comp.long_name;
        }

        if (hasRoute) {
            score += 25;
            reasons.push(`Contains route '${extractedRoute}' (+25)`);
        }
        if (hasDoorOrPremise) {
            score += 15;
            reasons.push("Contains door/premise (+15)");
        }
        if (hasNeighborhood) {
            score += 20;
            reasons.push(`Contains neighborhood '${extractedNeighborhood}' (+20)`);
        }
        if (extractedPostal) {
            score += 5;
            reasons.push("Contains postal code (+5)");
        }
        if (extractedLocality) {
            score += 5;
            reasons.push("Contains locality (+5)");
        }

        return {
            index,
            address: result.formatted_address || `Candidate #${index}`,
            locationType: locType,
            types,
            distanceMeters,
            score,
            reasons,
            hasRoute,
            hasDoorOrPremise,
            hasNeighborhood,
            extractedNeighborhood,
            extractedRoute,
            extractedPostal,
            extractedLocality,
            extractedDistrict,
            extractedState,
        };
    }

    static async resolveCoordinates(latitude: number, longitude: number): Promise<GeocodeLocationResult> {
        let geocodeStatus = "DISABLED";
        let geocodeError: string | undefined = "Google Geocoding API is unavailable or disabled.";

        if (GoogleMapsService.isGeocodingEnabled()) {
            try {
                const geoRes = await GoogleMapsService.reverseGeocode(latitude, longitude);
                geocodeStatus = geoRes.status || "ERROR";
                geocodeError = geoRes.error;

                if (geoRes.status === "OK" && geoRes.results.length > 0) {
                    const results = geoRes.results;
                    const evaluatedCandidates = results.map((r: any, idx: number) =>
                        ServiceabilityService.evaluateGeocodeCandidate(r, latitude, longitude, idx)
                    );
                    evaluatedCandidates.sort(
                        (a: EvaluatedGeocodeCandidate, b: EvaluatedGeocodeCandidate) =>
                            b.score - a.score || a.distanceMeters - b.distanceMeters
                    );

                    const winner = evaluatedCandidates[0];
                    const bestResult = results[winner.index];

                    const areaScoreMap = new Map<string, number>();
                    const addressCandidates: string[] = [];

                    for (const cand of evaluatedCandidates) {
                        const candResult = results[cand.index];
                        if (candResult.formatted_address && !addressCandidates.includes(candResult.formatted_address)) {
                            addressCandidates.push(candResult.formatted_address);
                        }
                        for (const comp of candResult.address_components || []) {
                            const types: string[] = comp.types || [];
                            if (
                                types.includes("neighborhood") ||
                                types.includes("sublocality_level_2") ||
                                types.includes("sublocality_level_1") ||
                                types.includes("sublocality")
                            ) {
                                const name = comp.long_name?.trim();
                                if (name) {
                                    const bonus = types.includes("neighborhood") ? 15 : types.includes("sublocality_level_2") ? 10 : 0;
                                    const existing = areaScoreMap.get(name) || -Infinity;
                                    if (cand.score + bonus > existing) {
                                        areaScoreMap.set(name, cand.score + bonus);
                                    }
                                }
                            }
                        }
                    }

                    const rankedCandidateAreas = Array.from(areaScoreMap.entries())
                        .sort((a, b) => b[1] - a[1])
                        .map(([areaName]) => areaName);

                    const parsed = parseGoogleAddressComponents(bestResult.address_components || [], {
                        types: bestResult.types || [],
                    });

                    const fallbackDistrict =
                        parsed.district ||
                        evaluatedCandidates.find((c: EvaluatedGeocodeCandidate) => c.extractedDistrict)?.extractedDistrict ||
                        "";
                    const fallbackState =
                        parsed.state ||
                        evaluatedCandidates.find((c: EvaluatedGeocodeCandidate) => c.extractedState)?.extractedState ||
                        "";
                    const fallbackCity =
                        parsed.city ||
                        evaluatedCandidates.find((c: EvaluatedGeocodeCandidate) => c.extractedLocality)?.extractedLocality ||
                        "";
                    const fallbackPostal =
                        parsed.postalCode ||
                        evaluatedCandidates.find((c: EvaluatedGeocodeCandidate) => c.extractedPostal)?.extractedPostal ||
                        undefined;

                    let street = parsed.street || "";
                    if (!street) {
                        const nearbyRouteCand = evaluatedCandidates.find((c: EvaluatedGeocodeCandidate) => {
                            if (!c.hasRoute || !c.extractedRoute || c.distanceMeters > 45) return false;
                            if (
                                parsed.area &&
                                c.extractedNeighborhood &&
                                c.extractedNeighborhood.toLowerCase() !== parsed.area.toLowerCase()
                            ) {
                                return false;
                            }
                            return true;
                        });
                        if (nearbyRouteCand?.extractedRoute) street = nearbyRouteCand.extractedRoute;
                    }

                    let nearestRoadName: string | undefined;
                    let snappedRoadPoint: { lat: number; lng: number } | undefined;
                    if (!street && GoogleMapsService.isRoadsEnabled()) {
                        const roadInfo = await GoogleMapsService.getNearestRoads({ lat: latitude, lng: longitude });
                        if (roadInfo.status === "OK") {
                            snappedRoadPoint = roadInfo.snappedPoint;
                            nearestRoadName = roadInfo.roadName;
                            if (roadInfo.roadName && (roadInfo.distanceMeters === undefined || roadInfo.distanceMeters <= 25)) {
                                street = roadInfo.roadName;
                            }
                        }
                    }

                    const doorNo = parsed.doorNo || "";
                    const buildingName = parsed.buildingName || "";
                    const cross = parsed.cross || "";
                    const resolvedCity = fallbackCity || "";
                    const canonicalDistrict = fallbackDistrict ? normalizeDistrictName(fallbackDistrict, resolvedCity) : "";
                    const area =
                        parsed.area ||
                        rankedCandidateAreas.find(
                            (a) =>
                                a.toLowerCase() !== resolvedCity.toLowerCase() &&
                                a.toLowerCase() !== canonicalDistrict.toLowerCase()
                        ) ||
                        "";
                    const sublocality = parsed.sublocality || parsed.sublocality2 || parsed.sublocality1 || "";
                    const locality = parsed.locality || "";
                    const landmark = parsed.landmark || "";

                    const validCandidateAreas = rankedCandidateAreas.filter(
                        (a) =>
                            a.toLowerCase() !== resolvedCity.toLowerCase() &&
                            a.toLowerCase() !== canonicalDistrict.toLowerCase()
                    );

                    const line1Components: string[] = [];
                    if (doorNo) line1Components.push(doorNo);
                    if (buildingName && !doorNo.includes(buildingName)) line1Components.push(buildingName);
                    if (street && !line1Components.includes(street)) line1Components.push(street);
                    const addressLine1 = line1Components.length > 0 ? line1Components.join(", ") : undefined;

                    const line2Components: string[] = [];
                    if (cross) line2Components.push(cross);
                    if (sublocality && sublocality !== area && !line2Components.includes(sublocality)) {
                        line2Components.push(sublocality);
                    }
                    if (area && !line2Components.includes(area)) line2Components.push(area);
                    if (landmark && !line2Components.includes(landmark)) line2Components.push(`Near ${landmark}`);
                    const addressLine2 = line2Components.length > 0 ? line2Components.join(", ") : undefined;

                    const locationType = bestResult.geometry?.location_type || "APPROXIMATE";

                    return {
                        placeId: bestResult.place_id || undefined,
                        doorNo: doorNo || undefined,
                        buildingName: buildingName || undefined,
                        street: street || undefined,
                        cross: cross || undefined,
                        neighbourhood: parsed.neighborhood || undefined,
                        area: area || undefined,
                        sublocality: sublocality || undefined,
                        locality: locality || undefined,
                        landmark: landmark || undefined,
                        addressLine1: addressLine1 || undefined,
                        addressLine2: addressLine2 || undefined,
                        state: fallbackState,
                        district: canonicalDistrict,
                        city: resolvedCity,
                        country: parsed.country || "",
                        serviceArea: area || parsed.sublocality1 || sublocality || undefined,
                        postalCode: fallbackPostal,
                        latitude,
                        longitude,
                        formattedAddress: bestResult.formatted_address,
                        precision: locationType,
                        hasMissingDoorNo: Boolean(!doorNo && !buildingName),
                        nearestRoadName,
                        snappedRoadPoint,
                        geocodeStatus: "OK",
                        candidateAreas: validCandidateAreas,
                        addressCandidates,
                        selectedReason: `Selected Candidate #${winner.index} (Score: ${winner.score}, LocationType: ${winner.locationType}, Proximity: ${winner.distanceMeters}m).`,
                        evaluatedCandidatesCount: results.length,
                        candidateScores: evaluatedCandidates.map((c: EvaluatedGeocodeCandidate) => ({
                            index: c.index,
                            address: c.address,
                            locationType: c.locationType,
                            types: c.types,
                            distanceMeters: c.distanceMeters,
                            score: c.score,
                            reasons: c.reasons,
                            extractedNeighborhood: c.extractedNeighborhood,
                            extractedRoute: c.extractedRoute,
                        })),
                    };
                } else if (geoRes.status && geoRes.status !== "ZERO_RESULTS") {
                    logger.warn(`[ServiceabilityService] Google Geocoding API status: ${geoRes.status} - ${geoRes.error || ""}`);
                }
            } catch (err: any) {
                geocodeStatus = "ERROR";
                geocodeError = err?.message || "Reverse geocoding failed.";
                logger.warn(`[ServiceabilityService] Google reverse geocode error: ${err?.message}`);
            }
        }

        return {
            doorNo: undefined,
            buildingName: undefined,
            street: undefined,
            cross: undefined,
            area: undefined,
            sublocality: undefined,
            locality: undefined,
            landmark: undefined,
            addressLine1: undefined,
            addressLine2: undefined,
            state: "",
            district: "",
            city: "",
            country: "",
            latitude,
            longitude,
            formattedAddress: undefined,
            precision: "UNKNOWN",
            hasMissingDoorNo: true,
            geocodeStatus,
            geocodeError,
            selectedReason: geocodeError || "Google reverse geocoding failed or returned no results",
            evaluatedCandidatesCount: 0,
            candidateScores: [],
        };
    }

    static async searchAddress(
        query: string,
        cityHint?: string,
        options?: { sessionToken?: string; latitude?: number; longitude?: number }
    ): Promise<AddressSearchResult[]> {
        const cleanQuery = query.trim();
        if (!cleanQuery) return [];
        const apiKey = GoogleMapsService.getServerApiKey();
        if (!apiKey) return [];

        const { suggestions } = await GoogleMapsService.autocompletePlaces(cleanQuery, {
            sessionToken: options?.sessionToken,
            cityHint,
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
        const { place, error } = await GoogleMapsService.getPlaceDetails(placeId, sessionToken);
        if (!place) return { place: null, error };
        return {
            place: {
                ...place,
                district: place.district ? normalizeDistrictName(place.district, place.city) : "",
                city: place.city || "",
            },
            error: undefined,
        };
    }

    static async submitLocationRequest(params: {
        requestType?: "CUSTOMER" | "SELLER" | "DELIVERY";
        source?: string;
        customerId?: string;
        sellerId?: string;
        name?: string;
        email?: string;
        phone?: string;
        state: string;
        district?: string;
        city?: string;
        locality?: string;
        road?: string;
        address?: string;
        postalCode?: string;
        placeId?: string;
        latitude?: number;
        longitude?: number;
        notes?: string;
    }) {
        const state = params.state?.trim();
        if (!state) {
            throw new Error("State is required to submit a location request.");
        }

        const { request, deduplicated } = await LocationRequestService.recordLocationRequest({
            requestType: params.requestType || "CUSTOMER",
            source: params.source,
            classification: "MANUAL_REQUEST",
            customerId: params.customerId,
            sellerId: params.sellerId,
            name: params.name,
            email: params.email,
            phone: params.phone,
            state,
            district: params.district || params.city,
            city: params.city || params.district,
            locality: params.locality,
            road: params.road,
            address: params.address,
            postalCode: params.postalCode,
            placeId: params.placeId,
            latitude: params.latitude,
            longitude: params.longitude,
            notes: params.notes,
        });

        try {
            await prisma.locationNotificationSubscription.create({
                data: {
                    customerId: params.customerId || null,
                    email: params.email?.trim().toLowerCase() || null,
                    state,
                    district: (params.district || params.city)?.trim() || null,
                    city: (params.city || params.district)?.trim() || null,
                    postalCode: params.postalCode?.trim() || null,
                    latitude: params.latitude !== undefined && params.latitude !== null ? params.latitude : null,
                    longitude: params.longitude !== undefined && params.longitude !== null ? params.longitude : null,
                    consent: true,
                },
            });
        } catch {
            // Ignore legacy subscription error
        }

        return {
            request,
            alreadySubmitted: deduplicated,
            message: deduplicated
                ? "We have already recorded demand for this area and added your interest!"
                : "Thank you for requesting AtlasBasket in your area! We will notify you as soon as operations launch.",
        };
    }

    static async subscribeNotifyMe(params: {
        customerId?: string;
        email?: string;
        state: string;
        district?: string;
        city?: string;
        locality?: string;
        postalCode?: string;
        latitude?: number;
        longitude?: number;
        consent: boolean;
    }) {
        return this.submitLocationRequest({
            requestType: "CUSTOMER",
            customerId: params.customerId,
            email: params.email,
            state: params.state,
            district: params.district,
            city: params.city,
            locality: params.locality,
            postalCode: params.postalCode,
            latitude: params.latitude,
            longitude: params.longitude,
        });
    }

    static async withdrawSubscription(id: string, customerId?: string) {
        const subscription = await prisma.locationNotificationSubscription.findUnique({ where: { id } });
        if (!subscription) throw new Error("Subscription not found.");
        if (customerId && subscription.customerId && subscription.customerId !== customerId) {
            throw new Error("Unauthorized to withdraw this subscription.");
        }
        await prisma.locationNotificationSubscription.delete({ where: { id } });
        return { success: true, message: "Subscription withdrawn successfully." };
    }
}
