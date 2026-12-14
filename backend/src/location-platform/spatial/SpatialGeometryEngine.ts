import { prisma } from "../../config/prisma.js";

/**
 * Spatial Geometry Engine (SRID 4326)
 *
 * Enforces ST_Covers semantics consistently:
 * - Points strictly inside a polygon ring (and outside any interior hole) -> covered
 * - Points lying on a polygon edge or vertex -> covered (boundary is inside)
 * - Supports GeoJSON Polygon and MultiPolygon (coordinates in [lng, lat] order)
 * - Supports optional PostGIS native ST_Covers acceleration when PostGIS is installed
 * - Never fabricates polygons or uses circular radius as primary serviceability
 */

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface GeoJsonPolygon {
  type: "Polygon";
  coordinates: number[][][];
}

export interface GeoJsonMultiPolygon {
  type: "MultiPolygon";
  coordinates: number[][][][];
}

export type SupportedGeoJson = GeoJsonPolygon | GeoJsonMultiPolygon;

export interface NormalizedPolygonGeometry {
  geometryType: "POLYGON" | "MULTIPOLYGON";
  geoJson: SupportedGeoJson;
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
  centerLat: number;
  centerLng: number;
  areaSqMeters: number;
}

export interface PolygonCoverEvaluation {
  covered: boolean;
  distanceToEdgeMeters: number | null;
  areaSqMeters: number;
}

const EARTH_RADIUS_METERS = 6_371_000;
const EDGE_EPSILON_DEG = 1e-9;

let postgisAvailableCache: boolean | null = null;

export async function isPostGisAvailable(): Promise<boolean> {
  if (postgisAvailableCache !== null) return postgisAvailableCache;
  try {
    const res: any[] = await prisma.$queryRaw`
      SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS installed
    `;
    postgisAvailableCache = Boolean(res?.[0]?.installed);
  } catch {
    postgisAvailableCache = false;
  }
  return postgisAvailableCache;
}

export function resetPostGisCacheForTest(val: boolean | null = null): void {
  postgisAvailableCache = val;
}

export function haversineDistanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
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

function toGeoPoint(pt: any): GeoPoint | null {
  if (!pt) return null;
  if (Array.isArray(pt) && pt.length >= 2) {
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
    return null;
  }
  if (typeof pt === "object") {
    const lat = Number(pt.lat ?? pt.latitude);
    const lng = Number(pt.lng ?? pt.longitude);
    if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
      return { lat, lng };
    }
  }
  return null;
}

function closeRingLngLat(points: GeoPoint[]): number[][] {
  const coords = points.map((p) => [p.lng, p.lat]);
  const first = coords[0];
  const last = coords[coords.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-12 || Math.abs(first[1] - last[1]) > 1e-12) {
    coords.push([first[0], first[1]]);
  }
  return coords;
}

function stripClosingPoint(points: GeoPoint[]): GeoPoint[] {
  if (points.length > 3) {
    const first = points[0];
    const last = points[points.length - 1];
    if (Math.abs(first.lat - last.lat) < 1e-12 && Math.abs(first.lng - last.lng) < 1e-12) {
      return points.slice(0, -1);
    }
  }
  return points;
}

/**
 * Parses Polygon or MultiPolygon from GeoJSON or [{lat, lng}] vertex arrays.
 */
export function normalizePolygonInput(input: unknown): NormalizedPolygonGeometry {
  let raw = input;
  if (typeof raw === "string") {
    raw = JSON.parse(raw);
  }
  if (!raw || typeof raw !== "object") {
    throw new Error("Polygon geometry must be a valid GeoJSON object or vertex array.");
  }

  const obj = raw as Record<string, any>;
  let geoJson: SupportedGeoJson | null = null;

  if (obj.type === "MultiPolygon" && Array.isArray(obj.coordinates) && obj.coordinates.length > 0) {
    const polys: number[][][][] = [];
    for (const polyRings of obj.coordinates) {
      if (!Array.isArray(polyRings) || polyRings.length === 0) continue;
      const rings: number[][][] = [];
      for (const ring of polyRings) {
        if (!Array.isArray(ring)) continue;
        const pts = stripClosingPoint(ring.map(toGeoPoint).filter(Boolean) as GeoPoint[]);
        if (pts.length >= 3) {
          rings.push(closeRingLngLat(pts));
        }
      }
      if (rings.length > 0) polys.push(rings);
    }
    if (polys.length === 0) {
      throw new Error("MultiPolygon must contain at least one valid polygon ring with 3+ vertices.");
    }
    geoJson = { type: "MultiPolygon", coordinates: polys };
  } else if (obj.type === "Polygon" && Array.isArray(obj.coordinates) && obj.coordinates.length > 0) {
    const rings: number[][][] = [];
    for (const ring of obj.coordinates) {
      if (!Array.isArray(ring)) continue;
      const pts = stripClosingPoint(ring.map(toGeoPoint).filter(Boolean) as GeoPoint[]);
      if (pts.length >= 3) {
        rings.push(closeRingLngLat(pts));
      }
    }
    if (rings.length === 0) {
      throw new Error("Polygon must contain at least 3 valid vertices.");
    }
    geoJson = { type: "Polygon", coordinates: rings };
  } else if (obj.geoJson || obj.polygonGeoJson) {
    return normalizePolygonInput(obj.geoJson || obj.polygonGeoJson);
  } else {
    const candidateRing = Array.isArray(obj)
      ? obj
      : Array.isArray(obj.polygon)
      ? obj.polygon
      : Array.isArray(obj.coordinates)
      ? obj.coordinates
      : Array.isArray(obj.ring)
      ? obj.ring
      : null;

    if (!candidateRing || candidateRing.length < 3) {
      throw new Error("Polygon geometry requires at least 3 valid latitude/longitude vertices.");
    }
    const pts = stripClosingPoint(candidateRing.map(toGeoPoint).filter(Boolean) as GeoPoint[]);
    if (pts.length < 3) {
      throw new Error("Polygon geometry requires at least 3 valid latitude/longitude vertices.");
    }
    geoJson = { type: "Polygon", coordinates: [closeRingLngLat(pts)] };
  }

  const allOuterPoints: GeoPoint[] = [];
  let totalArea = 0;

  if (geoJson.type === "Polygon") {
    const outer = stripClosingPoint(geoJson.coordinates[0].map((c) => ({ lat: c[1], lng: c[0] })));
    allOuterPoints.push(...outer);
    totalArea = computeRingAreaSqMeters(outer);
    for (let h = 1; h < geoJson.coordinates.length; h++) {
      const hole = stripClosingPoint(geoJson.coordinates[h].map((c) => ({ lat: c[1], lng: c[0] })));
      totalArea = Math.max(0, totalArea - computeRingAreaSqMeters(hole));
    }
  } else {
    for (const poly of geoJson.coordinates) {
      const outer = stripClosingPoint(poly[0].map((c) => ({ lat: c[1], lng: c[0] })));
      allOuterPoints.push(...outer);
      let polyArea = computeRingAreaSqMeters(outer);
      for (let h = 1; h < poly.length; h++) {
        const hole = stripClosingPoint(poly[h].map((c) => ({ lat: c[1], lng: c[0] })));
        polyArea = Math.max(0, polyArea - computeRingAreaSqMeters(hole));
      }
      totalArea += polyArea;
    }
  }

  const lats = allOuterPoints.map((p) => p.lat);
  const lngs = allOuterPoints.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const centerLat = allOuterPoints.reduce((s, p) => s + p.lat, 0) / allOuterPoints.length;
  const centerLng = allOuterPoints.reduce((s, p) => s + p.lng, 0) / allOuterPoints.length;

  return {
    geometryType: geoJson.type === "MultiPolygon" ? "MULTIPOLYGON" : "POLYGON",
    geoJson,
    minLat,
    maxLat,
    minLng,
    maxLng,
    centerLat,
    centerLng,
    areaSqMeters: totalArea,
  };
}

export function computeRingAreaSqMeters(ring: GeoPoint[]): number {
  if (!Array.isArray(ring) || ring.length < 3) return 0;
  const meanLatRad = (ring.reduce((s, p) => s + p.lat, 0) / ring.length) * (Math.PI / 180);
  const mPerLat = 111_320;
  const mPerLng = 111_320 * Math.max(Math.cos(meanLatRad), 0.1);
  let area2 = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const x1 = ring[j].lng * mPerLng;
    const y1 = ring[j].lat * mPerLat;
    const x2 = ring[i].lng * mPerLng;
    const y2 = ring[i].lat * mPerLat;
    area2 += x1 * y2 - x2 * y1;
  }
  return Math.abs(area2) / 2;
}

function isPointOnSegment(lat: number, lng: number, a: GeoPoint, b: GeoPoint): boolean {
  const dLat = b.lat - a.lat;
  const dLng = b.lng - a.lng;
  const segLenSq = dLat * dLat + dLng * dLng;
  if (segLenSq < 1e-20) {
    return Math.hypot(lat - a.lat, lng - a.lng) <= EDGE_EPSILON_DEG;
  }
  const cross = (lng - a.lng) * dLat - (lat - a.lat) * dLng;
  const segLen = Math.sqrt(segLenSq);
  if (Math.abs(cross) / segLen > EDGE_EPSILON_DEG) return false;
  const dot = (lat - a.lat) * dLat + (lng - a.lng) * dLng;
  if (dot < -EDGE_EPSILON_DEG * segLen || dot > segLenSq + EDGE_EPSILON_DEG * segLen) return false;
  return true;
}

function distancePointToSegmentMeters(lat: number, lng: number, a: GeoPoint, b: GeoPoint): number {
  const meanLatRad = (((a.lat + b.lat + lat) / 3) * Math.PI) / 180;
  const mPerLat = 111_320;
  const mPerLng = 111_320 * Math.max(Math.cos(meanLatRad), 0.1);
  const px = (lng - a.lng) * mPerLng;
  const py = (lat - a.lat) * mPerLat;
  const bx = (b.lng - a.lng) * mPerLng;
  const by = (b.lat - a.lat) * mPerLat;
  const lenSq = bx * bx + by * by;
  if (lenSq < 1e-9) return Math.round(Math.hypot(px, py));
  const t = Math.max(0, Math.min(1, (px * bx + py * by) / lenSq));
  return Math.round(Math.hypot(px - t * bx, py - t * by));
}

function distanceToRingMeters(lat: number, lng: number, ring: GeoPoint[]): number {
  let minDist = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const d = distancePointToSegmentMeters(lat, lng, ring[j], ring[i]);
    if (d < minDist) minDist = d;
  }
  return Number.isFinite(minDist) ? minDist : 0;
}

/**
 * ST_Covers (allowBoundaryPoints=true) or ST_Contains (allowBoundaryPoints=false) semantics for a single ring.
 */
export function ringCoversPoint(
  lat: number,
  lng: number,
  ring: GeoPoint[],
  allowBoundaryPoints = true
): boolean {
  if (ring.length < 3) return false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    if (isPointOnSegment(lat, lng, ring[j], ring[i])) {
      return allowBoundaryPoints;
    }
  }
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i].lat;
    const yi = ring[i].lng;
    const xj = ring[j].lat;
    const yj = ring[j].lng;
    const intersect = (yi > lng) !== (yj > lng) && lat < ((xj - xi) * (lng - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function polygonRingsCoverPoint(
  lat: number,
  lng: number,
  ringsLngLat: number[][][],
  allowBoundaryPoints = true
): PolygonCoverEvaluation {
  if (!ringsLngLat || ringsLngLat.length === 0) {
    return { covered: false, distanceToEdgeMeters: null, areaSqMeters: 0 };
  }
  const outer = stripClosingPoint(ringsLngLat[0].map((c) => ({ lat: c[1], lng: c[0] })));
  if (outer.length < 3) {
    return { covered: false, distanceToEdgeMeters: null, areaSqMeters: 0 };
  }

  let minEdgeDist = distanceToRingMeters(lat, lng, outer);
  let area = computeRingAreaSqMeters(outer);
  const inOuter = ringCoversPoint(lat, lng, outer, allowBoundaryPoints);

  if (!inOuter) {
    return { covered: false, distanceToEdgeMeters: minEdgeDist, areaSqMeters: area };
  }

  // Holes: point strictly inside a hole (or on hole boundary when allowBoundaryPoints=false) is excluded
  for (let h = 1; h < ringsLngLat.length; h++) {
    const hole = stripClosingPoint(ringsLngLat[h].map((c) => ({ lat: c[1], lng: c[0] })));
    if (hole.length < 3) continue;
    area = Math.max(0, area - computeRingAreaSqMeters(hole));
    const holeEdgeDist = distanceToRingMeters(lat, lng, hole);
    minEdgeDist = Math.min(minEdgeDist, holeEdgeDist);
    let onHoleEdge = false;
    for (let i = 0, j = hole.length - 1; i < hole.length; j = i++) {
      if (isPointOnSegment(lat, lng, hole[j], hole[i])) {
        onHoleEdge = true;
        break;
      }
    }
    if (onHoleEdge && !allowBoundaryPoints) {
      return { covered: false, distanceToEdgeMeters: holeEdgeDist, areaSqMeters: area };
    }
    if (!onHoleEdge && ringCoversPoint(lat, lng, hole, true)) {
      return { covered: false, distanceToEdgeMeters: holeEdgeDist, areaSqMeters: area };
    }
  }

  return { covered: true, distanceToEdgeMeters: minEdgeDist, areaSqMeters: area };
}

export function evaluateGeoJsonCoversPoint(
  lat: number,
  lng: number,
  rawGeoJson: any,
  allowBoundaryPoints = true
): PolygonCoverEvaluation {
  if (!rawGeoJson || typeof rawGeoJson !== "object") {
    return { covered: false, distanceToEdgeMeters: null, areaSqMeters: 0 };
  }

  if (rawGeoJson.type === "Polygon" && Array.isArray(rawGeoJson.coordinates)) {
    return polygonRingsCoverPoint(lat, lng, rawGeoJson.coordinates, allowBoundaryPoints);
  }

  if (rawGeoJson.type === "MultiPolygon" && Array.isArray(rawGeoJson.coordinates)) {
    let bestUncoveredDist: number | null = null;
    let totalArea = 0;
    for (const polyRings of rawGeoJson.coordinates) {
      const res = polygonRingsCoverPoint(lat, lng, polyRings, allowBoundaryPoints);
      totalArea += res.areaSqMeters;
      if (res.covered) {
        return { covered: true, distanceToEdgeMeters: res.distanceToEdgeMeters, areaSqMeters: totalArea };
      }
      if (res.distanceToEdgeMeters !== null) {
        bestUncoveredDist =
          bestUncoveredDist === null ? res.distanceToEdgeMeters : Math.min(bestUncoveredDist, res.distanceToEdgeMeters);
      }
    }
    return { covered: false, distanceToEdgeMeters: bestUncoveredDist, areaSqMeters: totalArea };
  }

  // Legacy { polygon: [{lat, lng}] } wrapper
  if (Array.isArray(rawGeoJson.polygon) && rawGeoJson.polygon.length >= 3) {
    const normalized = normalizePolygonInput(rawGeoJson);
    return evaluateGeoJsonCoversPoint(lat, lng, normalized.geoJson, allowBoundaryPoints);
  }

  return { covered: false, distanceToEdgeMeters: null, areaSqMeters: 0 };
}

/**
 * Optional PostGIS native ST_Covers / ST_Contains check for a point [lng, lat] in SRID 4326.
 * Returns geometry IDs covering the exact point when PostGIS is installed.
 */
export async function queryPostGisCoveringGeometryIds(
  lat: number,
  lng: number,
  allowBoundaryPoints = true
): Promise<string[] | null> {
  const hasPostGis = await isPostGisAvailable();
  if (!hasPostGis) return null;
  try {
    const rows: Array<{ id: string }> = allowBoundaryPoints
      ? await prisma.$queryRaw`
          SELECT id FROM service_area_geometries
          WHERE "isDraft" = false
            AND (
              (geom IS NOT NULL AND ST_Covers(geom, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)))
              OR (geom IS NULL AND "minLat" <= ${lat} AND "maxLat" >= ${lat} AND "minLng" <= ${lng} AND "maxLng" >= ${lng})
            )
        `
      : await prisma.$queryRaw`
          SELECT id FROM service_area_geometries
          WHERE "isDraft" = false
            AND (
              (geom IS NOT NULL AND ST_Contains(geom, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)))
              OR (geom IS NULL AND "minLat" <= ${lat} AND "maxLat" >= ${lat} AND "minLng" <= ${lng} AND "maxLng" >= ${lng})
            )
        `;
    return rows.map((r) => r.id);
  } catch {
    return null;
  }
}

// ─── Strict Polygon Geometry Validation & Overlap Detection ─────────────────

function segmentsIntersectProperly(a1: GeoPoint, a2: GeoPoint, b1: GeoPoint, b2: GeoPoint): boolean {
  const orient = (p: GeoPoint, q: GeoPoint, r: GeoPoint) =>
    (q.lng - p.lng) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lng - p.lng);
  const onBox = (p: GeoPoint, q: GeoPoint, r: GeoPoint) =>
    q.lat >= Math.min(p.lat, r.lat) - 1e-12 &&
    q.lat <= Math.max(p.lat, r.lat) + 1e-12 &&
    q.lng >= Math.min(p.lng, r.lng) - 1e-12 &&
    q.lng <= Math.max(p.lng, r.lng) + 1e-12;

  const o1 = orient(a1, a2, b1);
  const o2 = orient(a1, a2, b2);
  const o3 = orient(b1, b2, a1);
  const o4 = orient(b1, b2, a2);

  if (((o1 > 1e-12 && o2 < -1e-12) || (o1 < -1e-12 && o2 > 1e-12)) &&
      ((o3 > 1e-12 && o4 < -1e-12) || (o3 < -1e-12 && o4 > 1e-12))) {
    return true;
  }
  if (Math.abs(o1) <= 1e-12 && onBox(a1, b1, a2)) return true;
  if (Math.abs(o2) <= 1e-12 && onBox(a1, b2, a2)) return true;
  if (Math.abs(o3) <= 1e-12 && onBox(b1, a1, b2)) return true;
  if (Math.abs(o4) <= 1e-12 && onBox(b1, a2, b2)) return true;
  return false;
}

export function ringHasSelfIntersection(ring: GeoPoint[]): boolean {
  const n = ring.length;
  if (n < 4) return false;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent wraparound edge
      const b1 = ring[j];
      const b2 = ring[(j + 1) % n];
      if (segmentsIntersectProperly(a1, a2, b1, b2)) {
        return true;
      }
    }
  }
  return false;
}

export interface PolygonValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
  normalized?: NormalizedPolygonGeometry;
}

/**
 * Validates polygon geometry strictly without silently repairing invalid shapes.
 * Checks coordinate ranges, empty rings, degenerate area, ring self-intersections, and hole placement.
 */
export function validatePolygonGeometry(input: unknown): PolygonValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input) {
    return { valid: false, errors: ["Polygon geometry is required."], warnings };
  }

  let raw = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { valid: false, errors: ["Polygon geometry JSON could not be parsed."], warnings };
    }
  }

  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const obj = raw as Record<string, any>;
    const ringsToValidate: any[] = [];
    if (obj.type === "Polygon" && Array.isArray(obj.coordinates)) {
      ringsToValidate.push(...obj.coordinates);
    } else if (obj.type === "MultiPolygon" && Array.isArray(obj.coordinates)) {
      for (const poly of obj.coordinates) {
        if (Array.isArray(poly)) ringsToValidate.push(...poly);
      }
    } else if (Array.isArray(obj.polygon)) {
      ringsToValidate.push(obj.polygon);
    }
    for (const r of ringsToValidate) {
      if (!Array.isArray(r)) continue;
      for (const pt of r) {
        const parsed = toGeoPoint(pt);
        if (!parsed || (parsed.lat === 0 && parsed.lng === 0)) {
          errors.push("Polygon contains invalid or (0,0) coordinates out of valid range [-90..90, -180..180].");
          break;
        }
      }
      if (errors.length > 0) break;
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors, warnings };
  }

  let norm: NormalizedPolygonGeometry;
  try {
    norm = normalizePolygonInput(raw);
  } catch (err: any) {
    return { valid: false, errors: [err?.message || "Invalid polygon geometry."], warnings };
  }

  const polys =
    norm.geoJson.type === "MultiPolygon" ? norm.geoJson.coordinates : [norm.geoJson.coordinates];

  for (let pIdx = 0; pIdx < polys.length; pIdx++) {
    const polyRings = polys[pIdx];
    const outer = stripClosingPoint(polyRings[0].map((c) => ({ lat: c[1], lng: c[0] })));
    const uniqueKeyCount = new Set(outer.map((p) => `${p.lat.toFixed(7)},${p.lng.toFixed(7)}`)).size;
    if (uniqueKeyCount < 3) {
      errors.push(`Polygon #${pIdx + 1} must have at least 3 distinct vertices.`);
    }
    if (ringHasSelfIntersection(outer)) {
      errors.push(`Polygon #${pIdx + 1} outer ring self-intersects. Redraw without crossing edges.`);
    }
    for (let hIdx = 1; hIdx < polyRings.length; hIdx++) {
      const hole = stripClosingPoint(polyRings[hIdx].map((c) => ({ lat: c[1], lng: c[0] })));
      if (ringHasSelfIntersection(hole)) {
        errors.push(`Polygon #${pIdx + 1} interior hole #${hIdx} self-intersects.`);
      }
      if (hole.some((pt) => !ringCoversPoint(pt.lat, pt.lng, outer, true))) {
        errors.push(`Polygon #${pIdx + 1} interior hole #${hIdx} extends outside the outer boundary.`);
      }
      let holeCrossesOuter = false;
      for (let i = 0; i < hole.length && !holeCrossesOuter; i++) {
        const h1 = hole[i];
        const h2 = hole[(i + 1) % hole.length];
        for (let j = 0; j < outer.length; j++) {
          const o1 = outer[j];
          const o2 = outer[(j + 1) % outer.length];
          if (segmentsIntersectProperly(h1, h2, o1, o2)) {
            holeCrossesOuter = true;
            break;
          }
        }
      }
      if (holeCrossesOuter) {
        errors.push(`Polygon #${pIdx + 1} interior hole #${hIdx} intersects the outer boundary.`);
      }
    }
  }

  if (norm.areaSqMeters < 25) {
    errors.push(`Polygon area (${Math.round(norm.areaSqMeters)} m²) is too small or degenerate.`);
  } else if (norm.areaSqMeters < 1000) {
    warnings.push(`Polygon area is very small (${Math.round(norm.areaSqMeters)} m²). Verify this is intentional.`);
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    normalized: errors.length === 0 ? norm : undefined,
  };
}

function extractPolysWithHoles(geo: SupportedGeoJson): Array<{ outer: GeoPoint[]; holes: GeoPoint[][] }> {
  const polys = geo.type === "Polygon" ? [geo.coordinates] : geo.coordinates;
  return polys.map((poly) => ({
    outer: stripClosingPoint(poly[0].map((c) => ({ lat: c[1], lng: c[0] }))),
    holes: poly.slice(1).map((h) => stripClosingPoint(h.map((c) => ({ lat: c[1], lng: c[0] })))),
  }));
}

function pointStrictlyInPolyWithHoles(pt: GeoPoint, poly: { outer: GeoPoint[]; holes: GeoPoint[][] }): boolean {
  if (!ringCoversPoint(pt.lat, pt.lng, poly.outer, false)) return false;
  for (const h of poly.holes) {
    if (ringCoversPoint(pt.lat, pt.lng, h, true)) return false;
  }
  return true;
}

/**
 * Checks whether two GeoJSON polygons share interior/overlapping space.
 */
export function doGeoJsonPolygonsOverlap(a: SupportedGeoJson, b: SupportedGeoJson): boolean {
  const polysA = extractPolysWithHoles(a);
  const polysB = extractPolysWithHoles(b);

  for (const pA of polysA) {
    for (const pB of polysB) {
      if (pA.outer.some((pt) => pointStrictlyInPolyWithHoles(pt, pB))) return true;
      if (pB.outer.some((pt) => pointStrictlyInPolyWithHoles(pt, pA))) return true;
      for (let i = 0; i < pA.outer.length; i++) {
        const a1 = pA.outer[i];
        const a2 = pA.outer[(i + 1) % pA.outer.length];
        for (let j = 0; j < pB.outer.length; j++) {
          const b1 = pB.outer[j];
          const b2 = pB.outer[(j + 1) % pB.outer.length];
          if (segmentsIntersectProperly(a1, a2, b1, b2)) return true;
        }
      }
    }
  }
  return false;
}
