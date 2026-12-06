import { prisma } from "../../config/prisma.js";
import { logger } from "../../config/logger.js";
import { GoogleMapsService, parseGoogleAddressComponents } from "../../modules/delivery/services/googleMaps.service.js";
import { LocationConfigService } from "./locationConfig.service.js";

export type CanonicalAvailabilityStatus =
    | "AVAILABLE"
    | "COMING_SOON"
    | "LOCATION_REQUIRED"
    | "LOCATION_VERIFICATION_REQUIRED";

export type ServiceabilityStatus =
    | "AVAILABLE"
    | "COMING_SOON"
    | "DISTRICT_DISABLED"
    | "TOWN_DISABLED"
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
    serviceAreaId?: string;
    state?: string;
    district?: string;
    city?: string;
    town?: string;
    serviceArea?: string;
    locality?: string;
    area?: string;
    postalCode?: string;
    pincode?: string;
    address?: string;
    latitude?: number;
    longitude?: number;
    lat?: number;
    lng?: number;
    userRole?: "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST";
}

export interface MatchedServiceAreaSummary {
    id: string;
    name: string;
    districtId: string;
    districtName: string;
    townId?: string | null;
    townName?: string | null;
    postalCodes: string[];
    isActive: boolean;
    deliveryEligible: boolean;
    effectiveActive: boolean;
    hasBoundary?: boolean;
    boundaryMatchType?: "POLYGON" | "CIRCLE" | "NONE";
}

export interface ServiceabilityCheckResult {
    status: ServiceabilityStatus;
    availabilityStatus?: CanonicalAvailabilityStatus;
    serviceable?: boolean;
    isServiceable: boolean;
    reason?: string;
    detailStatus?: ServiceabilityStatus;
    inheritedStatus: string; // ENABLED, DISABLED_BY_STATE, DISABLED_BY_DISTRICT, DISABLED_BY_CITY, DISABLED_BY_SERVICE_AREA, MAINTENANCE, COMING_SOON, NOT_CONFIGURED, LOCATION_UNRESOLVED
    districtId?: string;
    townId?: string;
    serviceAreaId?: string;
    state?: string;
    district?: string;
    city?: string;
    town?: string;
    serviceArea?: string;
    locality?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    matchedServiceArea?: MatchedServiceAreaSummary | null;
    configurationVersion?: number;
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
    availableCities?: Array<{ id: string; name: string; district: string }>;
}

export interface GeocodeLocationResult {
    placeId?: string;
    doorNo?: string;
    buildingName?: string;
    street?: string;
    cross?: string;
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

// Canonical district mapping and aliases
export const DISTRICT_ALIASES: Record<string, string> = {
    "mysore": "Mysuru",
    "mysore district": "Mysuru",
    "mysuru": "Mysuru",
    "mysuru district": "Mysuru",
    "mysuru city": "Mysuru",
    "mysore city": "Mysuru",
    "bangalore": "Bengaluru Urban",
    "bangalore urban": "Bengaluru Urban",
    "bangalore rural": "Bengaluru Rural",
    "bangalore city": "Bengaluru Urban",
    "bengaluru": "Bengaluru Urban",
    "bengaluru urban": "Bengaluru Urban",
    "bengaluru rural": "Bengaluru Rural",
    "bengaluru city": "Bengaluru Urban",
    "belgaum": "Belagavi",
    "belgaum district": "Belagavi",
    "belagavi": "Belagavi",
    "belagavi district": "Belagavi",
    "bellary": "Ballari",
    "bellary district": "Ballari",
    "ballari": "Ballari",
    "ballari district": "Ballari",
    "bijapur": "Vijayapura",
    "bijapur district": "Vijayapura",
    "vijayapura": "Vijayapura",
    "vijayapura district": "Vijayapura",
    "gulbarga": "Kalaburagi",
    "gulbarga district": "Kalaburagi",
    "kalaburagi": "Kalaburagi",
    "kalaburagi district": "Kalaburagi",
    "chikmagalur": "Chikkamagaluru",
    "chikmagalur district": "Chikkamagaluru",
    "chickmagalur": "Chikkamagaluru",
    "chikkamagaluru": "Chikkamagaluru",
    "chikkamagaluru district": "Chikkamagaluru",
    "tumkur": "Tumakuru",
    "tumkur district": "Tumakuru",
    "tumakuru": "Tumakuru",
    "tumakuru district": "Tumakuru",
    "shimoga": "Shivamogga",
    "shimoga district": "Shivamogga",
    "shivamogga": "Shivamogga",
    "shivamogga district": "Shivamogga",
    "mangalore": "Dakshina Kannada",
    "mangalore district": "Dakshina Kannada",
    "mangaluru": "Dakshina Kannada",
    "mangaluru district": "Dakshina Kannada",
    "dakshina kannada": "Dakshina Kannada",
    "dakshina kannada district": "Dakshina Kannada",
    "uttara kannada": "Uttara Kannada",
    "uttara kannada district": "Uttara Kannada",
    "hubli": "Dharwad",
    "hubli district": "Dharwad",
    "hubballi": "Dharwad",
    "dharwad": "Dharwad",
    "dharwad district": "Dharwad",
    "dharwad-hubli": "Dharwad",
    "coorg": "Kodagu",
    "coorg district": "Kodagu",
    "kodagu": "Kodagu",
    "kodagu district": "Kodagu",
    "chamarajanagar": "Chamarajanagar",
    "chamarajanagar district": "Chamarajanagar",
    "chamarajanagara": "Chamarajanagar",
    "ramanagara": "Ramanagara",
    "ramanagara district": "Ramanagara",
    "ramnagaram": "Ramanagara",
    "vijayanagara": "Vijayanagara",
    "vijayanagara district": "Vijayanagara",
    "vijayanagar": "Vijayanagara",
    "hassan": "Hassan",
    "hassan district": "Hassan",
    "haveri": "Haveri",
    "haveri district": "Haveri",
    "mandya": "Mandya",
    "mandya district": "Mandya",
    "udupi": "Udupi",
    "udupi district": "Udupi",
    "yadgir": "Yadgir",
    "yadgir district": "Yadgir",
    "raichur": "Raichur",
    "raichur district": "Raichur",
    "koppal": "Koppal",
    "koppal district": "Koppal",
    "kolar": "Kolar",
    "kolar district": "Kolar",
    "gadag": "Gadag",
    "gadag district": "Gadag",
    "davanagere": "Davanagere",
    "davanagere district": "Davanagere",
    "chitradurga": "Chitradurga",
    "chitradurga district": "Chitradurga",
    "chikkaballapur": "Chikkaballapur",
    "chikkaballapur district": "Chikkaballapur",
    "bidar": "Bidar",
    "bidar district": "Bidar",
    "bagalkote": "Bagalkote",
    "bagalkote district": "Bagalkote",
    "bagalkot": "Bagalkote",
};

/**
 * Normalizes raw location strings by stripping administrative suffixes
 * and resolving against canonical district alias maps.
 */
export function normalizeDistrictName(rawName?: string): string {
    if (!rawName) return "";
    const trimmed = rawName.trim();
    const lower = trimmed.toLowerCase();
    if (DISTRICT_ALIASES[lower]) {
        return DISTRICT_ALIASES[lower];
    }

    // Strip suffixes: " District", " Dist", " Dist.", " Taluk", " Taluka", " City"
    const stripped = trimmed.replace(/\s+(district|dist\.?|taluk|taluka|city)$/i, "").trim();
    if (DISTRICT_ALIASES[stripped.toLowerCase()]) {
        return DISTRICT_ALIASES[stripped.toLowerCase()];
    }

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

export interface LatLngPoint {
    lat: number;
    lng: number;
}

export function extractBoundaryPolygon(boundaries: any): LatLngPoint[] | null {
    if (!boundaries || typeof boundaries !== "object") return null;

    const toLatLng = (pt: any): LatLngPoint | null => {
        if (!pt) return null;
        if (Array.isArray(pt) && pt.length >= 2) {
            const lng = Number(pt[0]);
            const lat = Number(pt[1]);
            if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
        }
        const lat = Number(pt.lat ?? pt.latitude);
        const lng = Number(pt.lng ?? pt.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
        return null;
    };

    const candidateRings = [boundaries.polygon, boundaries.coordinates, boundaries.ring];
    for (const ring of candidateRings) {
        if (Array.isArray(ring) && ring.length >= 3) {
            const parsed = ring.map(toLatLng).filter(Boolean) as LatLngPoint[];
            if (parsed.length >= 3) return parsed;
        }
    }

    const geoObj = boundaries.geoJson || boundaries;
    if (geoObj?.type === "Polygon" && Array.isArray(geoObj.coordinates?.[0]) && geoObj.coordinates[0].length >= 3) {
        const parsed = geoObj.coordinates[0].map(toLatLng).filter(Boolean) as LatLngPoint[];
        if (parsed.length >= 3) return parsed;
    }

    return null;
}

export function extractBoundaryCircle(boundaries: any): { center: LatLngPoint; radiusMeters: number | null } | null {
    if (!boundaries || typeof boundaries !== "object") return null;
    const centerRaw = boundaries.center || (boundaries.lat !== undefined && boundaries.lng !== undefined ? boundaries : null);
    if (!centerRaw) return null;
    const lat = Number(centerRaw.lat ?? centerRaw.latitude);
    const lng = Number(centerRaw.lng ?? centerRaw.longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const radius = boundaries.radiusMeters !== undefined ? Number(boundaries.radiusMeters) : null;
    return {
        center: { lat, lng },
        radiusMeters: radius !== null && Number.isFinite(radius) && radius > 0 ? radius : null,
    };
}

export function isPointInPolygon(lat: number, lng: number, polygon: LatLngPoint[]): boolean {
    if (!Array.isArray(polygon) || polygon.length < 3) return false;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const xi = polygon[i].lat;
        const yi = polygon[i].lng;
        const xj = polygon[j].lat;
        const yj = polygon[j].lng;

        const intersect =
            (yi > lng) !== (yj > lng) &&
            lat < ((xj - xi) * (lng - yi)) / (yj - yi || 1e-12) + xi;
        if (intersect) inside = !inside;
    }
    return inside;
}

export function evaluateBoundaryMatch(
    lat: number,
    lng: number,
    boundaries: any
): { matched: boolean; matchType: "POLYGON" | "CIRCLE" | "NONE"; distanceMeters: number | null } {
    if (!boundaries || typeof boundaries !== "object") {
        return { matched: false, matchType: "NONE", distanceMeters: null };
    }
    const polygon = extractBoundaryPolygon(boundaries);
    if (polygon && isPointInPolygon(lat, lng, polygon)) {
        return { matched: true, matchType: "POLYGON", distanceMeters: 0 };
    }

    const circle = extractBoundaryCircle(boundaries);
    if (circle) {
        const dist = ServiceabilityService.computeDistanceMeters(lat, lng, circle.center.lat, circle.center.lng);
        if (circle.radiusMeters !== null && dist <= circle.radiusMeters) {
            return { matched: true, matchType: "CIRCLE", distanceMeters: dist };
        }
        return { matched: false, matchType: "NONE", distanceMeters: dist };
    }

    return { matched: false, matchType: "NONE", distanceMeters: null };
}

function selectBestMatchingArea(
    areas: any[],
    opts: {
        serviceAreaId?: string;
        areaName?: string;
        townName?: string;
        cityName?: string;
        postalCode?: string;
        lat?: number;
        lng?: number;
        matchedTownId?: string;
        cityTowns?: any[];
        isDeliveryRole?: boolean;
    }
): { area: any | null; boundaryMatchType: "POLYGON" | "CIRCLE" | "NONE" } {
    if (!Array.isArray(areas) || areas.length === 0) {
        return { area: null, boundaryMatchType: "NONE" };
    }

    const hasCoords = typeof opts.lat === "number" && typeof opts.lng === "number" && Number.isFinite(opts.lat) && Number.isFinite(opts.lng);
    let bestArea: any = null;
    let bestScore = 0;
    let bestBoundaryType: "POLYGON" | "CIRCLE" | "NONE" = "NONE";

    for (const area of areas) {
        let score = 0;
        let areaBoundaryType: "POLYGON" | "CIRCLE" | "NONE" = "NONE";

        if (opts.serviceAreaId && area.id === opts.serviceAreaId) {
            score += 1200;
        }

        if (hasCoords && area.boundaries) {
            const bMatch = evaluateBoundaryMatch(opts.lat!, opts.lng!, area.boundaries);
            if (bMatch.matched) {
                score += bMatch.matchType === "POLYGON" ? 600 : 500;
                areaBoundaryType = bMatch.matchType;
            }
        }

        const candidateNames = [opts.areaName, opts.townName, opts.cityName].filter(Boolean) as string[];
        for (const candName of candidateNames) {
            if (area.name.toLowerCase() === candName.trim().toLowerCase()) {
                score += candName === opts.areaName ? 400 : 250;
                break;
            } else if (areLocationNamesSimilar(area.name, candName)) {
                score += candName === opts.areaName ? 280 : 180;
                break;
            }
        }

        if (opts.postalCode && Array.isArray(area.postalCodes) && area.postalCodes.includes(opts.postalCode)) {
            score += 180;
        }

        if (score === 0) {
            continue;
        }

        if (opts.matchedTownId && area.cityTownId === opts.matchedTownId) {
            score += 90;
        }

        // Tie-breaker when sharing PIN codes: check whether area + parent town are effective-enabled
        const parentTown = area.cityTownId && opts.cityTowns ? opts.cityTowns.find((t: any) => t.id === area.cityTownId) : null;
        const townEnabled = parentTown ? Boolean(parentTown.isActive) : true;
        const areaEnabled = Boolean(area.isActive) && (!opts.isDeliveryRole || Boolean(area.deliveryEligible));
        if (townEnabled && areaEnabled) {
            score += 25;
        }

        if (score > bestScore) {
            bestScore = score;
            bestArea = area;
            bestBoundaryType = areaBoundaryType;
        }
    }

    return { area: bestArea, boundaryMatchType: bestBoundaryType };
}

export class ServiceabilityService {
    /**
     * Determine whether the marketplace currently serves the given location with
     * strict hierarchical inheritance enforcement:
     * Global Policy -> State -> District -> Town -> Service Area (Locality)
     */
    static async checkServiceability(params: ServiceabilityCheckParams): Promise<ServiceabilityCheckResult> {
        let rawState = params.state?.trim() || "";
        let rawDistrict = params.district?.trim() || "";
        let rawCity = params.city?.trim() || "";
        let rawTown = params.town?.trim() || "";
        let rawServiceArea = (params.serviceArea || params.locality || params.area || "").trim();
        let postalCode = (params.postalCode || params.pincode || "").trim().replace(/\s+/g, "");
        if (!postalCode && params.address) {
            const pinMatch = params.address.match(/\b([1-9]\d{5})\b/);
            if (pinMatch) postalCode = pinMatch[1];
        }

        const rawLat = params.latitude ?? params.lat;
        const rawLng = params.longitude ?? params.lng;
        const lat = typeof rawLat === "number" && Number.isFinite(rawLat) ? rawLat : undefined;
        const lng = typeof rawLng === "number" && Number.isFinite(rawLng) ? rawLng : undefined;
        const hasValidCoords = lat !== undefined && lng !== undefined && !(lat === 0 && lng === 0);

        const role = (params.userRole || "CUSTOMER").toUpperCase() as "CUSTOMER" | "SELLER" | "DELIVERY" | "GUEST";
        const isDeliveryRole = role === "DELIVERY";
        const configurationVersion = await LocationConfigService.getVersion();

        // Query active states and districts for fallback selection lists
        let activeStates: Array<{ id: string; name: string }> = [];
        try {
            activeStates = await prisma.state.findMany({
                where: { isActive: true },
                select: { id: true, name: true },
                orderBy: { name: "asc" }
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
            activeDistrictWhere.state = { in: activeStates.map(s => s.name) };
        }

        let activeDistricts: Array<{ id: string; name: string; state: string }> = [];
        try {
            activeDistricts = await prisma.city.findMany({
                where: activeDistrictWhere,
                select: { id: true, name: true, state: true },
                orderBy: { name: "asc" }
            });
        } catch {
            activeDistricts = [];
        }

        // Empty location check (preserve UNKNOWN / NOT_CONFIGURED for legacy unit tests while exposing canonical availabilityStatus)
        const hasAnyLocationInput = Boolean(
            params.districtId ||
            params.townId ||
            params.serviceAreaId ||
            rawState ||
            rawDistrict ||
            rawCity ||
            rawTown ||
            rawServiceArea ||
            postalCode ||
            hasValidCoords
        );

        if (!hasAnyLocationInput) {
            return {
                status: "UNKNOWN",
                availabilityStatus: "LOCATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "LOCATION_REQUIRED",
                detailStatus: "UNKNOWN",
                inheritedStatus: "NOT_CONFIGURED",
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

        // 1. Direct Resolution by Database ID (Highest Fidelity)
        let district: any = null;
        let preMatchedTown: any = null;
        let preMatchedArea: any = null;
        let boundaryMatchType: "POLYGON" | "CIRCLE" | "NONE" = "NONE";

        if (params.districtId) {
            district = await prisma.city.findUnique({
                where: { id: params.districtId },
                include: { cityTowns: true, serviceAreas: true }
            });
        }

        if (!district && params.townId && prisma.cityTown?.findUnique) {
            const townRec = await prisma.cityTown.findUnique({
                where: { id: params.townId },
                include: {
                    district: { include: { cityTowns: true, serviceAreas: true } }
                }
            });
            if (townRec?.district) {
                district = townRec.district;
                preMatchedTown = townRec;
            }
        }

        if (!district && params.serviceAreaId && prisma.serviceArea?.findUnique) {
            const areaRec = await prisma.serviceArea.findUnique({
                where: { id: params.serviceAreaId },
                include: {
                    cityTown: true,
                    district: { include: { cityTowns: true, serviceAreas: true } }
                }
            });
            if (areaRec?.district) {
                district = areaRec.district;
                preMatchedArea = areaRec;
                if (areaRec.cityTown) preMatchedTown = areaRec.cityTown;
            }
        }

        // 2. Coordinate Boundary Polygon/Circle Lookup in DB before calling Google API
        if (hasValidCoords && prisma.serviceArea?.findMany && (!district || !preMatchedArea)) {
            try {
                const candidateBoundaryAreas = district
                    ? (district.serviceAreas || []).filter((a: any) => a.boundaries)
                    : await prisma.serviceArea.findMany({
                        where: { boundaries: { not: null } } as any,
                        include: {
                            cityTown: true,
                            district: { include: { cityTowns: true, serviceAreas: true } }
                        }
                    });

                const boundaryMatches: Array<{ area: any; matchType: "POLYGON" | "CIRCLE"; dist: number }> = [];
                for (const area of candidateBoundaryAreas) {
                    const m = evaluateBoundaryMatch(lat!, lng!, area.boundaries);
                    if (m.matched && m.matchType !== "NONE") {
                        boundaryMatches.push({ area, matchType: m.matchType, dist: m.distanceMeters ?? 0 });
                    }
                }

                if (boundaryMatches.length > 0) {
                    boundaryMatches.sort((a, b) => {
                        if (a.matchType !== b.matchType) return a.matchType === "POLYGON" ? -1 : 1;
                        return a.dist - b.dist;
                    });
                    const chosen = boundaryMatches[0];
                    preMatchedArea = chosen.area;
                    boundaryMatchType = chosen.matchType;
                    if (!district && chosen.area.district) {
                        district = chosen.area.district;
                    }
                    if (!preMatchedTown && chosen.area.cityTown) {
                        preMatchedTown = chosen.area.cityTown;
                    }
                }
            } catch {
                // Ignore if boundaries JSON filter isn't supported in lightweight mocks
            }
        }

        // 3. Google Reverse Geocoding Enrichment when coordinates are passed without full hierarchy
        let geocodeFailedWithNoTextFallback = false;
        if (hasValidCoords && (!district && (!rawDistrict && !postalCode && !rawCity && !rawTown && !rawServiceArea))) {
            try {
                const geo = await ServiceabilityService.resolveCoordinates(lat!, lng!);
                if (geo.geocodeStatus === "OK" && (geo.district || geo.city || geo.postalCode || geo.state)) {
                    rawState = rawState || geo.state || "";
                    rawDistrict = rawDistrict || geo.district || "";
                    rawCity = rawCity || geo.city || "";
                    rawServiceArea = rawServiceArea || geo.serviceArea || geo.area || geo.sublocality || "";
                    postalCode = postalCode || geo.postalCode || "";
                } else if (!rawState && !rawDistrict && !rawCity && !rawTown && !rawServiceArea && !postalCode) {
                    geocodeFailedWithNoTextFallback = true;
                }
            } catch {
                if (!rawState && !rawDistrict && !rawCity && !rawTown && !rawServiceArea && !postalCode) {
                    geocodeFailedWithNoTextFallback = true;
                }
            }
        } else if (hasValidCoords && (!postalCode || (!rawDistrict && !rawCity))) {
            // Non-blocking coordinate enrichment when caller already passed partial location
            try {
                const geo = await ServiceabilityService.resolveCoordinates(lat!, lng!);
                if (geo.geocodeStatus === "OK") {
                    if (!rawState && geo.state) rawState = geo.state;
                    if (!rawDistrict && geo.district) rawDistrict = geo.district;
                    if (!rawCity && geo.city) rawCity = geo.city;
                    if (!rawServiceArea && (geo.serviceArea || geo.area)) rawServiceArea = geo.serviceArea || geo.area || "";
                    if (!postalCode && geo.postalCode) postalCode = geo.postalCode;
                }
            } catch {
                // Never fail serviceability when text/PIN already exists
            }
        }

        if (geocodeFailedWithNoTextFallback && !district) {
            return {
                status: "LOCATION_UNRESOLVED",
                availabilityStatus: "LOCATION_VERIFICATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "LOCATION_VERIFICATION_REQUIRED",
                detailStatus: "LOCATION_UNRESOLVED",
                inheritedStatus: "LOCATION_UNRESOLVED",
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

        // Sync state hint if district loaded
        if (district && !rawState) {
            rawState = district.state;
        }

        // 4. Resolve District across DB Hierarchy if still not resolved
        // Note: check PIN code & specific Town/Locality BEFORE generic DISTRICT_ALIASES so e.g. "Vijayanagar, 570017" resolves to Mysuru, not Vijayanagara district!
        if (!district && postalCode && prisma.serviceArea?.findMany) {
            try {
                const pinAreas = await prisma.serviceArea.findMany({
                    where: { postalCodes: { has: postalCode } },
                    include: {
                        cityTown: true,
                        district: { include: { cityTowns: true, serviceAreas: true } }
                    }
                });
                if (pinAreas.length > 0) {
                    const { area: bestPinArea, boundaryMatchType: pinBType } = selectBestMatchingArea(pinAreas, {
                        areaName: rawServiceArea,
                        townName: rawTown,
                        cityName: rawCity,
                        postalCode,
                        lat,
                        lng,
                        cityTowns: pinAreas.map((p: any) => p.cityTown).filter(Boolean),
                        isDeliveryRole,
                    });
                    const chosenArea = bestPinArea || pinAreas[0];
                    if (chosenArea?.district) {
                        district = chosenArea.district;
                        preMatchedArea = preMatchedArea || chosenArea;
                        if (pinBType !== "NONE") boundaryMatchType = pinBType;
                        if (!preMatchedTown && chosenArea.cityTown) preMatchedTown = chosenArea.cityTown;
                        if (!rawState) rawState = district.state;
                    }
                }
            } catch {
                // Ignore if prisma mock lacks serviceArea.findMany
            }
        }

        // Lookup by explicit District name (or rawCity when District matches a City record)
        const rawDistrictOrCity = rawDistrict || rawCity;
        if (!district && rawDistrictOrCity) {
            const candidateDistrictTerms = [rawDistrict, rawCity].filter(Boolean);
            for (const term of candidateDistrictTerms) {
                const normalizedTerm = normalizeDistrictName(term);
                const stripped = term.replace(/\s+(district|dist\.?|taluk|taluka|city)$/i, "").trim();
                const districtQueryConditions: any[] = [
                    { name: { equals: normalizedTerm, mode: "insensitive" } },
                    { displayName: { equals: normalizedTerm, mode: "insensitive" } },
                    { name: { equals: term, mode: "insensitive" } },
                    { displayName: { equals: term, mode: "insensitive" } },
                ];
                if (stripped && stripped !== term && stripped !== normalizedTerm) {
                    districtQueryConditions.push(
                        { name: { equals: stripped, mode: "insensitive" } },
                        { displayName: { equals: stripped, mode: "insensitive" } }
                    );
                }

                if (rawState) {
                    district = await prisma.city.findFirst({
                        where: {
                            state: { equals: rawState, mode: "insensitive" },
                            OR: districtQueryConditions
                        },
                        include: { cityTowns: true, serviceAreas: true }
                    });
                }
                if (!district) {
                    district = await prisma.city.findFirst({
                        where: { OR: districtQueryConditions },
                        include: { cityTowns: true, serviceAreas: true }
                    });
                }
                if (district) break;
            }
        }

        // Lookup by Town (CityTown) if caller supplied a Town name (e.g., Nanjangud, Hunsur) in town or city!
        if (!district && prisma.cityTown?.findFirst) {
            const townTerms = [rawTown, rawCity, rawDistrict].filter(Boolean);
            for (const tTerm of townTerms) {
                try {
                    const townRec = await prisma.cityTown.findFirst({
                        where: {
                            OR: [
                                { name: { equals: tTerm, mode: "insensitive" } },
                                { displayName: { equals: tTerm, mode: "insensitive" } }
                            ]
                        },
                        include: {
                            district: { include: { cityTowns: true, serviceAreas: true } }
                        }
                    });
                    if (townRec?.district) {
                        district = townRec.district;
                        preMatchedTown = preMatchedTown || townRec;
                        if (!rawState) rawState = district.state;
                        break;
                    }
                } catch {
                    // Ignore in restricted mock prisma
                }
            }
        }

        // Lookup by ServiceArea (Locality) name if caller supplied locality in serviceArea / locality / city
        if (!district && prisma.serviceArea?.findMany) {
            const areaTerms = [rawServiceArea, rawCity, rawTown].filter(Boolean);
            for (const aTerm of areaTerms) {
                try {
                    const areaMatches = await prisma.serviceArea.findMany({
                        where: { name: { equals: aTerm, mode: "insensitive" } },
                        include: {
                            cityTown: true,
                            district: { include: { cityTowns: true, serviceAreas: true } }
                        }
                    });
                    if (areaMatches.length > 0) {
                        const { area: bestNamed } = selectBestMatchingArea(areaMatches, {
                            areaName: rawServiceArea || aTerm,
                            townName: rawTown,
                            cityName: rawCity,
                            postalCode,
                            lat,
                            lng,
                            isDeliveryRole,
                        });
                        const chosen = bestNamed || areaMatches[0];
                        if (chosen?.district) {
                            district = chosen.district;
                            preMatchedArea = preMatchedArea || chosen;
                            if (!preMatchedTown && chosen.cityTown) preMatchedTown = chosen.cityTown;
                            if (!rawState) rawState = district.state;
                            break;
                        }
                    }
                } catch {
                    // Ignore in restricted mock prisma
                }
            }
        }

        // Fuzzy lookup across DB districts / towns / areas as final DB safety net before declaring NOT_CONFIGURED
        if (!district && prisma.city?.findMany && (rawDistrict || rawCity || rawTown || rawServiceArea)) {
            try {
                const allDistricts = await prisma.city.findMany({
                    include: { cityTowns: true, serviceAreas: true }
                });
                const termsToCheck = [rawDistrict, rawCity, rawTown, rawServiceArea].filter(Boolean);

                for (const cand of allDistricts) {
                    if (termsToCheck.some(t => areLocationNamesSimilar(cand.name, t) || areLocationNamesSimilar(cand.displayName, t))) {
                        district = cand;
                        break;
                    }
                    const matchingTown = (cand.cityTowns || []).find((t: any) =>
                        termsToCheck.some(term => areLocationNamesSimilar(t.name, term) || areLocationNamesSimilar(t.displayName, term))
                    );
                    if (matchingTown) {
                        district = cand;
                        preMatchedTown = preMatchedTown || matchingTown;
                        break;
                    }
                    const matchingArea = (cand.serviceAreas || []).find((a: any) =>
                        termsToCheck.some(term => areLocationNamesSimilar(a.name, term))
                    );
                    if (matchingArea) {
                        district = cand;
                        preMatchedArea = preMatchedArea || matchingArea;
                        break;
                    }
                }
            } catch {
                // Ignore if findMany doesn't support include in mock
            }
        }

        // Check State active status AFTER we know state (from request OR resolved district)
        const stateToVerify = rawState || district?.state || "";
        let stateRecord: any = null;
        if (stateToVerify) {
            try {
                stateRecord = await prisma.state.findFirst({
                    where: { name: { equals: stateToVerify, mode: "insensitive" } }
                });
            } catch {
                stateRecord = null;
            }
        }

        if (stateRecord && !stateRecord.isActive) {
            return {
                status: "COMING_SOON",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_STATE",
                detailStatus: "COMING_SOON",
                inheritedStatus: "DISABLED_BY_STATE",
                state: stateRecord.name || stateToVerify,
                district: district ? (district.displayName || district.name) : rawDistrictOrCity || undefined,
                districtId: district?.id,
                postalCode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: `AtlasBasket is coming soon to ${stateRecord.name || stateToVerify}! State operations are currently paused.`,
                allowCustomerBrowsing: false,
                allowCustomerOrdering: false,
                allowSellerRegistration: false,
                allowShopCreation: false,
                deliveryEnabled: false,
                availableStates: activeStates,
                availableDistricts: activeDistricts,
            };
        }

        // If still only State was provided with no district, town, area, or postalCode
        if (!district && !rawDistrictOrCity && !rawTown && !rawServiceArea && !postalCode) {
            return {
                status: "NOT_SERVICEABLE",
                availabilityStatus: "LOCATION_REQUIRED",
                serviceable: false,
                isServiceable: false,
                reason: "DISTRICT_REQUIRED",
                detailStatus: "NOT_SERVICEABLE",
                inheritedStatus: "DISTRICT_REQUIRED",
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
        const districtDisplayName = district ? (district.displayName || district.name) : (rawDistrictOrCity || rawTown || rawServiceArea || postalCode || "Your Location");

        if (!district) {
            return {
                status: "COMING_SOON",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "NOT_CONFIGURED",
                detailStatus: "COMING_SOON",
                inheritedStatus: "NOT_CONFIGURED",
                state: stateDisplayName || undefined,
                district: districtDisplayName,
                postalCode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: `AtlasBasket has not yet launched in ${districtDisplayName}${stateDisplayName ? `, ${stateDisplayName}` : ""}. Coming soon!`,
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

        // Check if District Master is Disabled
        if (!district.isActive) {
            return {
                status: "DISTRICT_DISABLED",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_DISTRICT",
                detailStatus: "DISTRICT_DISABLED",
                inheritedStatus: "DISABLED_BY_DISTRICT",
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: district.comingSoonMessage || `AtlasBasket is currently not available in ${district.displayName || district.name}. Service is disabled.`,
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

        // Check Maintenance Mode
        if (district.maintenanceMode) {
            return {
                status: "MAINTENANCE",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "MAINTENANCE",
                detailStatus: "MAINTENANCE",
                inheritedStatus: "MAINTENANCE",
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                configurationVersion,
                message: district.customerNoticeMessage || `Operations in ${district.displayName || district.name} are undergoing scheduled maintenance. Please check back shortly.`,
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

        // Check Launch Status
        if (district.launchStatus === "COMING_SOON" || district.launchStatus === "PLANNED") {
            return {
                status: "COMING_SOON",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "COMING_SOON",
                detailStatus: "COMING_SOON",
                inheritedStatus: "COMING_SOON",
                districtId: district.id,
                state: district.state,
                district: district.displayName || district.name,
                postalCode: postalCode || undefined,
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

        // Role-specific availability checks on District
        if (role === "SELLER") {
            if (!district.isSellerEnabled || !district.allowSellerRegistration) {
                return {
                    status: "SELLER_UNAVAILABLE",
                    availabilityStatus: "COMING_SOON",
                    serviceable: false,
                    isServiceable: false,
                    reason: "SELLER_DISABLED_BY_DISTRICT",
                    detailStatus: "SELLER_UNAVAILABLE",
                    inheritedStatus: "SELLER_DISABLED_BY_DISTRICT",
                    districtId: district.id,
                    state: district.state,
                    district: district.displayName || district.name,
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
        } else if (role === "DELIVERY") {
            if (!district.isDeliveryEnabled) {
                return {
                    status: "DISTRICT_DISABLED",
                    availabilityStatus: "COMING_SOON",
                    serviceable: false,
                    isServiceable: false,
                    reason: "DELIVERY_DISABLED_BY_DISTRICT",
                    detailStatus: "DISTRICT_DISABLED",
                    inheritedStatus: "DISABLED_BY_DISTRICT",
                    districtId: district.id,
                    state: district.state,
                    district: district.displayName || district.name,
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
        } else if (role === "CUSTOMER") {
            if (!district.isCustomerEnabled) {
                return {
                    status: "CUSTOMER_UNAVAILABLE",
                    availabilityStatus: "COMING_SOON",
                    serviceable: false,
                    isServiceable: false,
                    reason: "CUSTOMER_DISABLED_BY_DISTRICT",
                    detailStatus: "CUSTOMER_UNAVAILABLE",
                    inheritedStatus: "CUSTOMER_DISABLED_BY_DISTRICT",
                    districtId: district.id,
                    state: district.state,
                    district: district.displayName || district.name,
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
        }

        // 5. Town Resolution & Verification (respecting parent District + individual Town toggle)
        let matchedTown: any = preMatchedTown
            ? cityTowns.find((t: any) => t.id === preMatchedTown.id) || preMatchedTown
            : null;
        if (!matchedTown && params.townId) {
            matchedTown = cityTowns.find((t: any) => t.id === params.townId);
        }
        if (!matchedTown) {
            const townCandidates = [rawTown, rawCity].filter(
                (t) => Boolean(t) && !areLocationNamesSimilar(t, district.name) && !areLocationNamesSimilar(t, district.displayName)
            );
            for (const cand of townCandidates) {
                matchedTown = cityTowns.find(
                    (t: any) =>
                        t.name.toLowerCase() === cand.toLowerCase() ||
                        (t.displayName && t.displayName.toLowerCase() === cand.toLowerCase()) ||
                        areLocationNamesSimilar(t.name, cand) ||
                        areLocationNamesSimilar(t.displayName, cand)
                );
                if (matchedTown) break;
            }
        }

        // 6. Service Area (Locality) Resolution by ID / Boundary Polygon & Circle / Name / PIN Code
        let matchedArea: any = preMatchedArea
            ? serviceAreas.find((a: any) => a.id === preMatchedArea.id) || preMatchedArea
            : null;
        if (!matchedArea || (hasValidCoords && boundaryMatchType === "NONE")) {
            const { area: resolvedArea, boundaryMatchType: resolvedBType } = selectBestMatchingArea(serviceAreas, {
                serviceAreaId: params.serviceAreaId,
                areaName: rawServiceArea,
                townName: rawTown,
                cityName: rawCity,
                postalCode,
                lat,
                lng,
                matchedTownId: matchedTown?.id,
                cityTowns,
                isDeliveryRole,
            });
            if (resolvedArea) {
                matchedArea = resolvedArea;
                boundaryMatchType = resolvedBType;
            }
        }

        // Link parent town from matched service area if town wasn't explicitly set
        if (matchedArea?.cityTownId && !matchedTown) {
            matchedTown = cityTowns.find((t: any) => t.id === matchedArea.cityTownId) || null;
        }

        // Check Town availability FIRST (Rule 2: disabled town blocks all localities inside it)
        if (matchedTown && !matchedTown.isActive) {
            const resolvedCityTownName = matchedTown.displayName || matchedTown.name;
            return {
                status: "TOWN_DISABLED",
                availabilityStatus: "COMING_SOON",
                serviceable: false,
                isServiceable: false,
                reason: "DISABLED_BY_CITY",
                detailStatus: "TOWN_DISABLED",
                inheritedStatus: "DISABLED_BY_CITY",
                districtId: district.id,
                townId: matchedTown.id,
                serviceAreaId: matchedArea?.id,
                state: district.state,
                district: district.displayName || district.name,
                city: resolvedCityTownName,
                town: resolvedCityTownName,
                serviceArea: matchedArea?.name || rawServiceArea || undefined,
                locality: matchedArea?.name || rawServiceArea || undefined,
                postalCode: postalCode || undefined,
                latitude: lat,
                longitude: lng,
                matchedServiceArea: matchedArea ? {
                    id: matchedArea.id,
                    name: matchedArea.name,
                    districtId: district.id,
                    districtName: district.displayName || district.name,
                    townId: matchedTown.id,
                    townName: resolvedCityTownName,
                    postalCodes: matchedArea.postalCodes || [],
                    isActive: Boolean(matchedArea.isActive),
                    deliveryEligible: Boolean(matchedArea.deliveryEligible),
                    effectiveActive: false,
                    hasBoundary: Boolean(matchedArea.boundaries),
                    boundaryMatchType,
                } : null,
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

        // Check Service Area availability (Rule 3 & 4: locality disabled or deliveryEligible false for delivery role)
        if (matchedArea) {
            const areaBlocked = !matchedArea.isActive || (isDeliveryRole && !matchedArea.deliveryEligible);
            if (areaBlocked) {
                const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
                return {
                    status: "SERVICE_AREA_DISABLED",
                    availabilityStatus: "COMING_SOON",
                    serviceable: false,
                    isServiceable: false,
                    reason: "DISABLED_BY_SERVICE_AREA",
                    detailStatus: "SERVICE_AREA_DISABLED",
                    inheritedStatus: "DISABLED_BY_SERVICE_AREA",
                    districtId: district.id,
                    townId: matchedTown?.id || matchedArea.cityTownId || undefined,
                    serviceAreaId: matchedArea.id,
                    state: district.state,
                    district: district.displayName || district.name,
                    city: resolvedTownName,
                    town: resolvedTownName,
                    serviceArea: matchedArea.name,
                    locality: matchedArea.name,
                    postalCode: postalCode || undefined,
                    latitude: lat,
                    longitude: lng,
                    matchedServiceArea: {
                        id: matchedArea.id,
                        name: matchedArea.name,
                        districtId: district.id,
                        districtName: district.displayName || district.name,
                        townId: matchedTown?.id || matchedArea.cityTownId || null,
                        townName: resolvedTownName || null,
                        postalCodes: matchedArea.postalCodes || [],
                        isActive: Boolean(matchedArea.isActive),
                        deliveryEligible: Boolean(matchedArea.deliveryEligible),
                        effectiveActive: false,
                        hasBoundary: Boolean(matchedArea.boundaries),
                        boundaryMatchType,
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
        } else if (matchedTown) {
            // If user selected/resolved an entire Town (no specific area matched), check if the town has configured serviceAreas where ALL of them are disabled
            const townAreas = serviceAreas.filter((a: any) => a.cityTownId === matchedTown.id);
            if (townAreas.length > 0 && townAreas.every((a: any) => !a.isActive)) {
                const resolvedTownName = matchedTown.displayName || matchedTown.name;
                return {
                    status: "SERVICE_AREA_DISABLED",
                    availabilityStatus: "COMING_SOON",
                    serviceable: false,
                    isServiceable: false,
                    reason: "ALL_TOWN_LOCALITIES_DISABLED",
                    detailStatus: "SERVICE_AREA_DISABLED",
                    inheritedStatus: "DISABLED_BY_SERVICE_AREA",
                    districtId: district.id,
                    townId: matchedTown.id,
                    state: district.state,
                    district: district.displayName || district.name,
                    city: resolvedTownName,
                    town: resolvedTownName,
                    postalCode: postalCode || undefined,
                    latitude: lat,
                    longitude: lng,
                    configurationVersion,
                    message: `All delivery localities in ${resolvedTownName} are currently paused.`,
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

        // District, Town, and Locality are all operational!
        const resolvedTownName = matchedTown?.displayName || matchedTown?.name;
        const resolvedCityName = resolvedTownName || district.displayName || district.name;
        const resolvedAreaName = matchedArea?.name || rawServiceArea || undefined;

        return {
            status: "AVAILABLE",
            availabilityStatus: "AVAILABLE",
            serviceable: true,
            isServiceable: true,
            reason: "ENABLED",
            detailStatus: "AVAILABLE",
            inheritedStatus: "ENABLED",
            districtId: district.id,
            townId: matchedTown?.id,
            serviceAreaId: matchedArea?.id,
            state: district.state,
            district: district.displayName || district.name,
            city: resolvedCityName,
            town: resolvedTownName,
            postalCode: postalCode || undefined,
            serviceArea: resolvedAreaName,
            locality: resolvedAreaName,
            latitude: lat,
            longitude: lng,
            matchedServiceArea: matchedArea ? {
                id: matchedArea.id,
                name: matchedArea.name,
                districtId: district.id,
                districtName: district.displayName || district.name,
                townId: matchedTown?.id || matchedArea.cityTownId || null,
                townName: resolvedTownName || null,
                postalCodes: matchedArea.postalCodes || [],
                isActive: Boolean(matchedArea.isActive),
                deliveryEligible: Boolean(matchedArea.deliveryEligible),
                effectiveActive: true,
                hasBoundary: Boolean(matchedArea.boundaries),
                boundaryMatchType,
            } : null,
            configurationVersion,
            message: `Delivery is active in ${resolvedAreaName || resolvedCityName}, ${district.state}.`,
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

    /**
     * Compute Haversine distance in meters between two lat/lng coordinates
     */
    static computeDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
        const R = 6371000;
        const dLat = ((lat2 - lat1) * Math.PI) / 180;
        const dLng = ((lng2 - lng1) * Math.PI) / 180;
        const a =
            Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) * Math.sin(dLng / 2);
        const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
        return Math.round(R * c);
    }

    /**
     * Multi-Result Reverse-Geocoding Evaluation Algorithm:
     * Evaluates a Google Geocoding candidate based on geometry location_type, proximity to pin,
     * presence of route, door/premise, and specific layout / neighborhood.
     */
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

        // Penalize broad polygons if they lack street/route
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

        // Component analysis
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
            if (cTypes.includes("postal_code")) {
                extractedPostal = comp.long_name;
            }
            if (cTypes.includes("locality")) {
                extractedLocality = comp.long_name;
            }
            if (cTypes.includes("administrative_area_level_2")) {
                extractedDistrict = comp.long_name;
            }
            if (cTypes.includes("administrative_area_level_1")) {
                extractedState = comp.long_name;
            }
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

    /**
     * Resolve GPS coordinates to human-readable administrative hierarchy via Google Geocoding API
     * (and Roads API Nearest Roads solely for road-name identification when Geocoding lacks a route).
     * Authoritative pin: Always preserves the exact entrance pin coordinates passed in.
     * NEVER snaps a stationary pickup/drop-off pin to an unrelated road and NEVER defaults to an arbitrary district.
     */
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

                    // 1. Evaluate all candidates with multi-factor scoring
                    const evaluatedCandidates = results.map((r: any, idx: number) =>
                        ServiceabilityService.evaluateGeocodeCandidate(r, latitude, longitude, idx)
                    );

                    // Sort descending by score, tie-breaking by closer distance
                    evaluatedCandidates.sort(
                        (a: EvaluatedGeocodeCandidate, b: EvaluatedGeocodeCandidate) =>
                            b.score - a.score || a.distanceMeters - b.distanceMeters
                    );

                    const winner = evaluatedCandidates[0];
                    const bestResult = results[winner.index];

                    // 2. Rank candidate areas/neighbourhoods by candidate scores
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
                                    const bonus = types.includes("neighborhood")
                                        ? 15
                                        : types.includes("sublocality_level_2")
                                        ? 10
                                        : 0;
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

                    // 3. Strict Component Mapping preserving every hierarchical level
                    const parsed = parseGoogleAddressComponents(bestResult.address_components || [], {
                        types: bestResult.types || [],
                    });

                    // Supplement missing administrative levels from other Google candidates (never copy city into district)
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

                    // Strict road resolution: inspect immediate candidate (<= 45m) in the same neighbourhood/area,
                    // then optionally Roads API nearestRoads solely for road-name identification (never moves the pin).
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
                        if (nearbyRouteCand?.extractedRoute) {
                            street = nearbyRouteCand.extractedRoute;
                        }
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
                    const canonicalDistrict = fallbackDistrict ? normalizeDistrictName(fallbackDistrict) : "";
                    const resolvedCity = fallbackCity || "";
                    const area =
                        parsed.area ||
                        rankedCandidateAreas.find(
                            (a) =>
                                a.toLowerCase() !== resolvedCity.toLowerCase() &&
                                a.toLowerCase() !== canonicalDistrict.toLowerCase()
                        ) ||
                        "";
                    const sublocality = parsed.sublocality || parsed.sublocality2 || parsed.sublocality1 || "";
                    const locality = parsed.locality || resolvedCity || area || "";
                    const landmark = parsed.landmark || "";

                    const validCandidateAreas = rankedCandidateAreas.filter(
                        (a) =>
                            a.toLowerCase() !== resolvedCity.toLowerCase() &&
                            a.toLowerCase() !== canonicalDistrict.toLowerCase()
                    );

                    // Build address lines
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

                    logger.info(`[ServiceabilityService] Coordinates evaluated: (${latitude}, ${longitude})`);
                    logger.info(
                        `[ServiceabilityService] Evaluated ${results.length} candidates. Top winner: Index #${winner.index} with Score ${winner.score}.`
                    );

                    return {
                        placeId: bestResult.place_id || undefined,
                        doorNo: doorNo || undefined,
                        buildingName: buildingName || undefined,
                        street: street || undefined,
                        cross: cross || undefined,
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
                        serviceArea: parsed.sublocality1 || area || undefined,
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
                        selectedReason: `Selected Candidate #${winner.index} (Score: ${winner.score}, LocationType: ${winner.locationType}, Proximity: ${winner.distanceMeters}m). Reasons: ${winner.reasons.join(", ")}`,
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

        // Return empty result when Google Geocoding fails or is unavailable - never substitute Nominatim or an arbitrary district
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

    /**
     * Search address, building, street, main/cross road, apartment, locality, or landmark
     * using Google Places Autocomplete (New) with session tokens and field masks.
     */
    static async searchAddress(
        query: string,
        cityHint?: string,
        options?: { sessionToken?: string; latitude?: number; longitude?: number }
    ): Promise<AddressSearchResult[]> {
        const cleanQuery = query.trim();
        if (!cleanQuery) return [];

        const apiKey = GoogleMapsService.getServerApiKey();
        if (!apiKey) {
            return [];
        }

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

    /**
     * Resolve full Place Details (New) for a selected Google Place ID.
     */
    static async getPlaceDetails(placeId: string, sessionToken?: string) {
        const { place, error } = await GoogleMapsService.getPlaceDetails(placeId, sessionToken);
        if (!place) {
            return { place: null, error };
        }
        return {
            place: {
                ...place,
                district: place.district ? normalizeDistrictName(place.district) : "",
                city: place.city || "",
            },
            error: undefined,
        };
    }

    /**
     * Submit a Customer or Seller Location Request to launch in their city
     */
    static async submitLocationRequest(params: {
        requestType?: "CUSTOMER" | "SELLER";
        customerId?: string;
        sellerId?: string;
        name?: string;
        email?: string;
        phone?: string;
        state: string;
        district?: string;
        city?: string;
        postalCode?: string;
        latitude?: number;
        longitude?: number;
        notes?: string;
    }) {
        const state = params.state.trim();
        const district = (params.district || params.city)?.trim() || null;
        const city = (params.city || district)?.trim() || null;
        const requestType = params.requestType || "CUSTOMER";
        const email = params.email?.trim().toLowerCase() || null;

        if (!state) {
            throw new Error("State is required to submit a location request.");
        }

        // Check for recent duplicate request (within past 7 days) to avoid spam
        const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
        const duplicate = await prisma.locationRequest.findFirst({
            where: {
                requestType,
                state: { equals: state, mode: "insensitive" },
                ...(district ? { district: { equals: district, mode: "insensitive" } } : {}),
                createdAt: { gte: sevenDaysAgo },
                OR: [
                    ...(params.customerId ? [{ customerId: params.customerId }] : []),
                    ...(params.sellerId ? [{ sellerId: params.sellerId }] : []),
                    ...(email ? [{ email }] : [])
                ]
            }
        });

        if (duplicate) {
            return {
                request: duplicate,
                alreadySubmitted: true,
                message: "You have already submitted a launch request for this area. We have recorded your interest!"
            };
        }

        const request = await prisma.locationRequest.create({
            data: {
                requestType,
                customerId: params.customerId || null,
                sellerId: params.sellerId || null,
                name: params.name?.trim() || null,
                email,
                phone: params.phone?.trim() || null,
                state,
                district,
                city,
                postalCode: params.postalCode?.trim() || null,
                latitude: params.latitude !== undefined && params.latitude !== null ? params.latitude : null,
                longitude: params.longitude !== undefined && params.longitude !== null ? params.longitude : null,
                status: "PENDING",
            }
        });

        // Also add to legacy location notification subscriptions for backward compatibility
        try {
            await prisma.locationNotificationSubscription.create({
                data: {
                    customerId: params.customerId || null,
                    email,
                    state,
                    district,
                    city,
                    postalCode: params.postalCode?.trim() || null,
                    latitude: params.latitude !== undefined && params.latitude !== null ? params.latitude : null,
                    longitude: params.longitude !== undefined && params.longitude !== null ? params.longitude : null,
                    consent: true,
                }
            });
        } catch {
            // Ignore legacy subscription error
        }

        return {
            request,
            alreadySubmitted: false,
            message: "Thank you for requesting AtlasBasket in your area! We will notify you as soon as operations launch."
        };
    }

    /**
     * Legacy notify-me subscription method maintained for backward compatibility
     */
    static async subscribeNotifyMe(params: {
        customerId?: string;
        email?: string;
        state: string;
        district?: string;
        city?: string;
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
            postalCode: params.postalCode,
            latitude: params.latitude,
            longitude: params.longitude,
        });
    }

    /**
     * Withdraw subscription
     */
    static async withdrawSubscription(id: string, customerId?: string) {
        const subscription = await prisma.locationNotificationSubscription.findUnique({
            where: { id },
        });

        if (!subscription) {
            throw new Error("Subscription not found.");
        }

        if (customerId && subscription.customerId && subscription.customerId !== customerId) {
            throw new Error("Unauthorized to withdraw this subscription.");
        }

        await prisma.locationNotificationSubscription.delete({
            where: { id },
        });

        return { success: true, message: "Subscription withdrawn successfully." };
    }
}
