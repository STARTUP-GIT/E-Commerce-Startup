export interface LatLngPoint {
    lat: number;
    lng: number;
}

export interface NormalizedBoundaryGeometry {
    geometryType: "POLYGON" | "CIRCLE" | "NONE";
    boundaries: Record<string, any> | null;
    polygonGeoJson: { type: "Polygon"; coordinates: number[][][] } | null;
    centerLat: number | null;
    centerLng: number | null;
    radiusMeters: number | null;
    minLat: number | null;
    maxLat: number | null;
    minLng: number | null;
    maxLng: number | null;
}

export interface BoundaryMatchResult {
    matched: boolean;
    matchType: "POLYGON" | "CIRCLE" | "NONE";
    distanceMeters: number | null;
    distanceToEdgeMeters: number | null;
    areaSqMeters: number | null;
}

const EARTH_RADIUS_METERS = 6371000;
const EDGE_EPSILON_DEG = 1e-6; // ~0.11m tolerance for boundary points

function distancePointToSegmentMeters(lat: number, lng: number, a: LatLngPoint, b: LatLngPoint): number {
    const meanLatRad = (((a.lat + b.lat + lat) / 3) * Math.PI) / 180;
    const mPerLat = 111320;
    const mPerLng = 111320 * Math.max(Math.cos(meanLatRad), 0.1);

    const px = (lng - a.lng) * mPerLng;
    const py = (lat - a.lat) * mPerLat;
    const bx = (b.lng - a.lng) * mPerLng;
    const by = (b.lat - a.lat) * mPerLat;

    const lenSq = bx * bx + by * by;
    if (lenSq < 1e-9) {
        return Math.round(Math.hypot(px, py));
    }
    const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
    const projX = t * bx;
    const projY = t * by;
    return Math.round(Math.hypot(px - projX, py - projY));
}

export function distanceToPolygonBoundaryMeters(lat: number, lng: number, polygon: LatLngPoint[]): number | null {
    if (!Array.isArray(polygon) || polygon.length < 3) return null;
    let minDist = Infinity;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const d = distancePointToSegmentMeters(lat, lng, polygon[j], polygon[i]);
        if (d < minDist) minDist = d;
    }
    return Number.isFinite(minDist) ? minDist : null;
}

export function isValidCoordinatePair(lat?: unknown, lng?: unknown): boolean {
    if (lat === undefined || lat === null || lng === undefined || lng === null) return false;
    if (typeof lat === "string" && lat.trim() === "") return false;
    if (typeof lng === "string" && lng.trim() === "") return false;
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return false;
    if (nLat < -90 || nLat > 90 || nLng < -180 || nLng > 180) return false;
    if (nLat === 0 && nLng === 0) return false;
    return true;
}

export function computeDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos((lat1 * Math.PI) / 180) *
            Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) *
            Math.sin(dLng / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return Math.round(EARTH_RADIUS_METERS * c);
}

export function extractBoundaryPolygon(boundaries: any): LatLngPoint[] | null {
    if (!boundaries || typeof boundaries !== "object") return null;

    const toLatLng = (pt: any): LatLngPoint | null => {
        if (!pt) return null;
        if (Array.isArray(pt) && pt.length >= 2) {
            const lng = Number(pt[0]);
            const lat = Number(pt[1]);
            if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
                return { lat, lng };
            }
        }
        if (typeof pt === "object") {
            const lat = Number(pt.lat ?? pt.latitude);
            const lng = Number(pt.lng ?? pt.longitude);
            if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
                return { lat, lng };
            }
        }
        return null;
    };

    const candidateRings = [boundaries.polygon, boundaries.coordinates, boundaries.ring];
    for (const ring of candidateRings) {
        if (Array.isArray(ring) && ring.length >= 3) {
            const parsed = ring.map(toLatLng).filter(Boolean) as LatLngPoint[];
            if (parsed.length >= 3) return stripClosingVertex(parsed);
        }
    }

    const geoObj = boundaries.polygonGeoJson || boundaries.geoJson || boundaries;
    if (geoObj?.type === "Polygon" && Array.isArray(geoObj.coordinates?.[0]) && geoObj.coordinates[0].length >= 3) {
        const parsed = geoObj.coordinates[0].map(toLatLng).filter(Boolean) as LatLngPoint[];
        if (parsed.length >= 3) return stripClosingVertex(parsed);
    }

    return null;
}

function stripClosingVertex(pts: LatLngPoint[]): LatLngPoint[] {
    if (pts.length > 3) {
        const first = pts[0];
        const last = pts[pts.length - 1];
        if (Math.abs(first.lat - last.lat) < 1e-9 && Math.abs(first.lng - last.lng) < 1e-9) {
            return pts.slice(0, -1);
        }
    }
    return pts;
}

export function extractBoundaryCircle(boundaries: any): { center: LatLngPoint; radiusMeters: number | null } | null {
    if (!boundaries || typeof boundaries !== "object") return null;
    const centerRaw =
        boundaries.center ||
        (boundaries.centerLat !== undefined && boundaries.centerLng !== undefined
            ? { lat: boundaries.centerLat, lng: boundaries.centerLng }
            : boundaries.lat !== undefined && boundaries.lng !== undefined
            ? boundaries
            : null);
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

function isPointOnSegment(lat: number, lng: number, a: LatLngPoint, b: LatLngPoint, eps = EDGE_EPSILON_DEG): boolean {
    const cross = (lng - a.lng) * (b.lat - a.lat) - (lat - a.lat) * (b.lng - a.lng);
    const segLen = Math.hypot(b.lat - a.lat, b.lng - a.lng);
    if (segLen < 1e-12) {
        return Math.hypot(lat - a.lat, lng - a.lng) <= eps;
    }
    if (Math.abs(cross) / segLen > eps) return false;
    const dot = (lat - a.lat) * (b.lat - a.lat) + (lng - a.lng) * (b.lng - a.lng);
    if (dot < -eps * segLen) return false;
    const sqLen = segLen * segLen;
    if (dot > sqLen + eps * segLen) return false;
    return true;
}

export function isPointInPolygon(lat: number, lng: number, polygon: LatLngPoint[]): boolean {
    if (!Array.isArray(polygon) || polygon.length < 3) return false;

    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        if (isPointOnSegment(lat, lng, polygon[j], polygon[i])) {
            return true;
        }
    }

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

/**
 * Approximates polygon area in square meters using spherical excess / equirectangular projection.
 */
export function computePolygonAreaSqMeters(polygon: LatLngPoint[]): number {
    if (!Array.isArray(polygon) || polygon.length < 3) return 0;
    const meanLatRad = (polygon.reduce((sum, p) => sum + p.lat, 0) / polygon.length) * (Math.PI / 180);
    const metersPerDegLat = 111320;
    const metersPerDegLng = 111320 * Math.cos(meanLatRad);

    let area2 = 0;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const x1 = polygon[j].lng * metersPerDegLng;
        const y1 = polygon[j].lat * metersPerDegLat;
        const x2 = polygon[i].lng * metersPerDegLng;
        const y2 = polygon[i].lat * metersPerDegLat;
        area2 += x1 * y2 - x2 * y1;
    }
    return Math.abs(area2) / 2;
}

export function normalizeGeometryFromInput(raw: any): NormalizedBoundaryGeometry {
    if (raw === null || raw === undefined || raw === "") {
        return {
            geometryType: "NONE",
            boundaries: null,
            polygonGeoJson: null,
            centerLat: null,
            centerLng: null,
            radiusMeters: null,
            minLat: null,
            maxLat: null,
            minLng: null,
            maxLng: null,
        };
    }

    let parsed = raw;
    if (typeof raw === "string") {
        try {
            parsed = JSON.parse(raw);
        } catch {
            throw new Error("Invalid boundaries JSON format.");
        }
    }
    if (typeof parsed !== "object") {
        throw new Error("Boundaries must be a valid JSON object.");
    }

    const polygon = extractBoundaryPolygon(parsed);
    const circle = extractBoundaryCircle(parsed);

    if (
        parsed.polygon !== undefined &&
        Array.isArray(parsed.polygon) &&
        parsed.polygon.length > 0 &&
        (!polygon || polygon.length < 3)
    ) {
        throw new Error("Coverage polygon requires at least 3 valid latitude/longitude vertices.");
    }

    const sanitized: Record<string, any> = {};
    let geometryType: "POLYGON" | "CIRCLE" | "NONE" = "NONE";
    let polygonGeoJson: { type: "Polygon"; coordinates: number[][][] } | null = null;
    let centerLat: number | null = null;
    let centerLng: number | null = null;
    let radiusMeters: number | null = null;
    let minLat: number | null = null;
    let maxLat: number | null = null;
    let minLng: number | null = null;
    let maxLng: number | null = null;

    if (polygon && polygon.length >= 3) {
        geometryType = "POLYGON";
        sanitized.polygon = polygon;
        polygonGeoJson = {
            type: "Polygon",
            coordinates: [[...polygon.map((p) => [p.lng, p.lat]), [polygon[0].lng, polygon[0].lat]]],
        };
        sanitized.geoJson = polygonGeoJson;

        minLat = Math.min(...polygon.map((p) => p.lat));
        maxLat = Math.max(...polygon.map((p) => p.lat));
        minLng = Math.min(...polygon.map((p) => p.lng));
        maxLng = Math.max(...polygon.map((p) => p.lng));

        centerLat = Number((polygon.reduce((s, p) => s + p.lat, 0) / polygon.length).toFixed(6));
        centerLng = Number((polygon.reduce((s, p) => s + p.lng, 0) / polygon.length).toFixed(6));
        sanitized.center = { lat: centerLat, lng: centerLng };
    }

    if (circle) {
        if (geometryType === "NONE") {
            geometryType = circle.radiusMeters !== null ? "CIRCLE" : "NONE";
        }
        centerLat = circle.center.lat;
        centerLng = circle.center.lng;
        sanitized.center = circle.center;
        if (circle.radiusMeters !== null) {
            radiusMeters = Math.round(circle.radiusMeters);
            sanitized.radiusMeters = radiusMeters;
            if (geometryType === "CIRCLE") {
                const dLat = radiusMeters / 111320;
                const dLng = radiusMeters / (111320 * Math.max(Math.cos((centerLat * Math.PI) / 180), 0.1));
                minLat = centerLat - dLat;
                maxLat = centerLat + dLat;
                minLng = centerLng - dLng;
                maxLng = centerLng + dLng;
            }
        }
    }

    if (typeof parsed.notes === "string" && parsed.notes.trim()) {
        sanitized.notes = parsed.notes.trim();
    }

    return {
        geometryType,
        boundaries: Object.keys(sanitized).length > 0 ? sanitized : null,
        polygonGeoJson,
        centerLat,
        centerLng,
        radiusMeters,
        minLat,
        maxLat,
        minLng,
        maxLng,
    };
}

export function evaluateAreaBoundaryMatch(lat: number, lng: number, areaOrBoundaries: any): BoundaryMatchResult {
    if (!areaOrBoundaries || typeof areaOrBoundaries !== "object") {
        return { matched: false, matchType: "NONE", distanceMeters: null, distanceToEdgeMeters: null, areaSqMeters: null };
    }

    const sourceObj = areaOrBoundaries.polygonGeoJson
        ? { polygonGeoJson: areaOrBoundaries.polygonGeoJson, ...(areaOrBoundaries.boundaries || {}) }
        : areaOrBoundaries.boundaries && typeof areaOrBoundaries.boundaries === "object"
        ? areaOrBoundaries.boundaries
        : areaOrBoundaries;

    const polygon = extractBoundaryPolygon(sourceObj);
    if (polygon && polygon.length >= 3) {
        const edgeDist = distanceToPolygonBoundaryMeters(lat, lng, polygon);
        const hasBbox =
            typeof areaOrBoundaries.minLat === "number" &&
            typeof areaOrBoundaries.maxLat === "number" &&
            typeof areaOrBoundaries.minLng === "number" &&
            typeof areaOrBoundaries.maxLng === "number";

        if (hasBbox) {
            const outsideBbox =
                lat < areaOrBoundaries.minLat - EDGE_EPSILON_DEG ||
                lat > areaOrBoundaries.maxLat + EDGE_EPSILON_DEG ||
                lng < areaOrBoundaries.minLng - EDGE_EPSILON_DEG ||
                lng > areaOrBoundaries.maxLng + EDGE_EPSILON_DEG;
            if (outsideBbox) {
                return {
                    matched: false,
                    matchType: "NONE",
                    distanceMeters: edgeDist,
                    distanceToEdgeMeters: edgeDist,
                    areaSqMeters: null,
                };
            }
        }

        if (isPointInPolygon(lat, lng, polygon)) {
            return {
                matched: true,
                matchType: "POLYGON",
                distanceMeters: 0,
                distanceToEdgeMeters: edgeDist,
                areaSqMeters: computePolygonAreaSqMeters(polygon),
            };
        }
        return {
            matched: false,
            matchType: "NONE",
            distanceMeters: edgeDist,
            distanceToEdgeMeters: edgeDist,
            areaSqMeters: null,
        };
    }

    const circle =
        extractBoundaryCircle(sourceObj) ||
        (typeof areaOrBoundaries.centerLat === "number" && typeof areaOrBoundaries.centerLng === "number"
            ? {
                  center: { lat: areaOrBoundaries.centerLat, lng: areaOrBoundaries.centerLng },
                  radiusMeters: areaOrBoundaries.radiusMeters ?? null,
              }
            : null);

    if (circle && circle.radiusMeters !== null) {
        const dist = computeDistanceMeters(lat, lng, circle.center.lat, circle.center.lng);
        const edgeDist = Math.abs(dist - circle.radiusMeters);
        if (dist <= circle.radiusMeters) {
            return {
                matched: true,
                matchType: "CIRCLE",
                distanceMeters: dist,
                distanceToEdgeMeters: edgeDist,
                areaSqMeters: Math.PI * circle.radiusMeters * circle.radiusMeters,
            };
        }
        return {
            matched: false,
            matchType: "NONE",
            distanceMeters: dist,
            distanceToEdgeMeters: edgeDist,
            areaSqMeters: null,
        };
    }

    return { matched: false, matchType: "NONE", distanceMeters: null, distanceToEdgeMeters: null, areaSqMeters: null };
}

function segmentsIntersect(a1: LatLngPoint, a2: LatLngPoint, b1: LatLngPoint, b2: LatLngPoint): boolean {
    const orient = (p: LatLngPoint, q: LatLngPoint, r: LatLngPoint) =>
        (q.lng - p.lng) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lng - p.lng);
    const o1 = orient(a1, a2, b1);
    const o2 = orient(a1, a2, b2);
    const o3 = orient(b1, b2, a1);
    const o4 = orient(b1, b2, a2);
    if ((o1 > 0 && o2 < 0 || o1 < 0 && o2 > 0) && (o3 > 0 && o4 < 0 || o3 < 0 && o4 > 0)) {
        return true;
    }
    if (Math.abs(o1) < EDGE_EPSILON_DEG && isPointOnSegment(b1.lat, b1.lng, a1, a2)) return true;
    if (Math.abs(o2) < EDGE_EPSILON_DEG && isPointOnSegment(b2.lat, b2.lng, a1, a2)) return true;
    if (Math.abs(o3) < EDGE_EPSILON_DEG && isPointOnSegment(a1.lat, a1.lng, b1, b2)) return true;
    if (Math.abs(o4) < EDGE_EPSILON_DEG && isPointOnSegment(a2.lat, a2.lng, b1, b2)) return true;
    return false;
}

export function doAreasGeographicallyOverlap(areaA: any, areaB: any): boolean {
    if (!areaA || !areaB || areaA.id === areaB.id) return false;
    const polyA = extractBoundaryPolygon(areaA.polygonGeoJson || areaA.boundaries);
    const polyB = extractBoundaryPolygon(areaB.polygonGeoJson || areaB.boundaries);

    if (polyA && polyB) {
        if (polyA.some((pt) => isPointInPolygon(pt.lat, pt.lng, polyB))) return true;
        if (polyB.some((pt) => isPointInPolygon(pt.lat, pt.lng, polyA))) return true;
        for (let i = 0; i < polyA.length; i++) {
            const a1 = polyA[i];
            const a2 = polyA[(i + 1) % polyA.length];
            for (let j = 0; j < polyB.length; j++) {
                const b1 = polyB[j];
                const b2 = polyB[(j + 1) % polyB.length];
                if (segmentsIntersect(a1, a2, b1, b2)) return true;
            }
        }
        return false;
    }

    const circA = extractBoundaryCircle(areaA.boundaries || areaA);
    const circB = extractBoundaryCircle(areaB.boundaries || areaB);
    if (circA && circA.radiusMeters && circB && circB.radiusMeters) {
        const dist = computeDistanceMeters(circA.center.lat, circA.center.lng, circB.center.lat, circB.center.lng);
        return dist <= circA.radiusMeters + circB.radiusMeters;
    }

    if (polyA && circB && circB.radiusMeters) {
        if (isPointInPolygon(circB.center.lat, circB.center.lng, polyA)) return true;
        return polyA.some(
            (pt) => computeDistanceMeters(pt.lat, pt.lng, circB.center.lat, circB.center.lng) <= circB.radiusMeters!
        );
    }

    if (polyB && circA && circA.radiusMeters) {
        if (isPointInPolygon(circA.center.lat, circA.center.lng, polyB)) return true;
        return polyB.some(
            (pt) => computeDistanceMeters(pt.lat, pt.lng, circA.center.lat, circA.center.lng) <= circA.radiusMeters!
        );
    }

    return false;
}
