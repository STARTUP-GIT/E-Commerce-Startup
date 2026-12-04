import React, { useMemo } from "react";
import { Alert, Linking, Pressable, StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path, Polyline } from "react-native-svg";
import { AlertTriangle, Compass, MapPin, Navigation } from "lucide-react-native";
import { colors } from "../theme";

interface LatLng {
  lat: number;
  lng: number;
}

function toValidLatLng(lat?: number | null, lng?: number | null): LatLng | null {
  if (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  ) {
    return { lat, lng };
  }
  return null;
}

function decodeEncodedPolyline(encoded?: string | null): LatLng[] {
  if (!encoded) return [];
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let shift = 0;
    let result = 0;
    let byte = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lat += result & 1 ? ~(result >> 1) : result >> 1;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    lng += result & 1 ? ~(result >> 1) : result >> 1;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return points;
}

export function RouteMap({
  pickupAddress,
  dropoffAddress,
  pickupLat,
  pickupLng,
  dropoffLat,
  dropoffLng,
  riderLat,
  riderLng,
  distanceKm,
  durationMins,
  toPickup,
  pickupUrl,
  dropoffUrl,
  polyline,
  snappedRiderPath,
  travelModeUsed,
  routeStatus,
  warningMessage,
  riderAccuracyMeters,
  riderLastUpdatedAt,
}: {
  pickupAddress: string;
  dropoffAddress: string;
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
  riderLat?: number | null;
  riderLng?: number | null;
  distanceKm?: number;
  durationMins?: number;
  toPickup: boolean;
  pickupUrl?: string;
  dropoffUrl?: string;
  polyline?: string | null;
  snappedRiderPath?: LatLng[] | null;
  travelModeUsed?: string | null;
  routeStatus?: string | null;
  warningMessage?: string | null;
  riderAccuracyMeters?: number | null;
  riderLastUpdatedAt?: string | null;
}) {
  const destination = toPickup ? pickupAddress : dropoffAddress;
  const targetName = toPickup ? "Pickup Location" : "Customer Location";

  const navMode = travelModeUsed === "TWO_WHEELER" ? "two-wheeler" : "driving";
  const targetCoord = toPickup
    ? toValidLatLng(pickupLat, pickupLng)
    : toValidLatLng(dropoffLat, dropoffLng);
  const fallback = targetCoord
    ? `https://www.google.com/maps/dir/?api=1&destination=${targetCoord.lat},${targetCoord.lng}&travelmode=${navMode}`
    : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}&travelmode=${navMode}`;
  const url = (toPickup ? pickupUrl : dropoffUrl) || fallback;

  const projection = useMemo(() => {
    const routePts = decodeEncodedPolyline(polyline);
    const snappedPts = Array.isArray(snappedRiderPath) ? snappedRiderPath : [];
    const allCoords: LatLng[] = [...routePts, ...snappedPts];
    const pickupCoord = toValidLatLng(pickupLat, pickupLng);
    const dropoffCoord = toValidLatLng(dropoffLat, dropoffLng);
    const riderCoord = toValidLatLng(riderLat, riderLng);

    if (pickupCoord) allCoords.push(pickupCoord);
    if (dropoffCoord) allCoords.push(dropoffCoord);
    if (riderCoord) allCoords.push(riderCoord);

    if (allCoords.length === 0) return null;

    let minLat = allCoords[0].lat;
    let maxLat = allCoords[0].lat;
    let minLng = allCoords[0].lng;
    let maxLng = allCoords[0].lng;

    for (const c of allCoords) {
      if (c.lat < minLat) minLat = c.lat;
      if (c.lat > maxLat) maxLat = c.lat;
      if (c.lng < minLng) minLng = c.lng;
      if (c.lng > maxLng) maxLng = c.lng;
    }

    const latSpan = Math.max(0.002, maxLat - minLat);
    const lngSpan = Math.max(0.002, maxLng - minLng);
    const padX = 28;
    const padY = 24;
    const width = 360 - padX * 2;
    const height = 180 - padY * 2;

    const project = (pt: LatLng) => {
      const x = padX + ((pt.lng - minLng) / lngSpan) * width;
      const y = padY + (1 - (pt.lat - minLat) / latSpan) * height;
      return { x: Number(x.toFixed(1)), y: Number(y.toFixed(1)) };
    };

    const routeSvgPts = routePts
      .map((pt) => {
        const p = project(pt);
        return `${p.x},${p.y}`;
      })
      .join(" ");

    const snappedSvgPts = snappedPts
      .map((pt) => {
        const p = project(pt);
        return `${p.x},${p.y}`;
      })
      .join(" ");

    return {
      routeSvgPts,
      snappedSvgPts,
      pickupPt: pickupCoord ? project(pickupCoord) : null,
      dropoffPt: dropoffCoord ? project(dropoffCoord) : null,
      riderPt: riderCoord ? project(riderCoord) : null,
    };
  }, [polyline, snappedRiderPath, pickupLat, pickupLng, dropoffLat, dropoffLng, riderLat, riderLng]);

  const openMaps = async () => {
    try {
      await Linking.openURL(url);
    } catch (error) {
      console.error("Could not open delivery navigation.", error);
      Alert.alert("Navigation unavailable", "Could not open directions for this delivery.");
    }
  };

  const modeLabel =
    travelModeUsed === "TWO_WHEELER"
      ? "Two-Wheeler"
      : travelModeUsed === "DRIVE"
        ? "Drive Fallback"
        : travelModeUsed === "STRAIGHT_LINE_FALLBACK"
          ? "Est. Fallback"
          : "Road Route";

  return (
    <View style={styles.container}>
      {warningMessage || routeStatus === "UNAVAILABLE" ? (
        <View style={styles.warningBar}>
          <AlertTriangle size={12} color="#f59e0b" />
          <Text style={styles.warningText} numberOfLines={2}>
            {warningMessage || "Routes API unavailable for this segment."}
          </Text>
        </View>
      ) : null}

      <View style={styles.canvas}>
        <Svg viewBox="0 0 360 180" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
          <Path
            d="M0 30H360M0 60H360M0 90H360M0 120H360M0 150H360M45 0V180M90 0V180M135 0V180M180 0V180M225 0V180M270 0V180M315 0V180"
            stroke="rgba(255,255,255,0.045)"
            strokeWidth="1"
          />
          {projection?.snappedSvgPts ? (
            <Polyline
              points={projection.snappedSvgPts}
              fill="none"
              stroke="#14b8a6"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : null}
          {projection?.routeSvgPts ? (
            <Polyline
              points={projection.routeSvgPts}
              fill="none"
              stroke={toPickup ? "#f97316" : "#3b82f6"}
              strokeWidth="3.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ) : projection?.pickupPt && projection?.dropoffPt ? (
            <Path
              d={`M${projection.pickupPt.x} ${projection.pickupPt.y} L${projection.dropoffPt.x} ${projection.dropoffPt.y}`}
              fill="none"
              stroke="rgba(255,255,255,0.35)"
              strokeWidth="2"
              strokeDasharray="5 5"
            />
          ) : null}

          {projection?.pickupPt ? (
            <Circle
              cx={projection.pickupPt.x}
              cy={projection.pickupPt.y}
              r="7"
              fill="#ea580c"
              stroke="#ffffff"
              strokeWidth="2"
            />
          ) : null}
          {projection?.dropoffPt ? (
            <Circle
              cx={projection.dropoffPt.x}
              cy={projection.dropoffPt.y}
              r="7"
              fill="#16a34a"
              stroke="#ffffff"
              strokeWidth="2"
            />
          ) : null}
          {projection?.riderPt ? (
            <Circle
              cx={projection.riderPt.x}
              cy={projection.riderPt.y}
              r="6"
              fill="#3b82f6"
              stroke="#ffffff"
              strokeWidth="2"
            />
          ) : null}
        </Svg>

        <View style={styles.mapBadge}>
          <View style={styles.mapLive} />
          <Text style={styles.mapBadgeText}>{modeLabel}</Text>
        </View>

        {!projection ? (
          <Text style={styles.noCoordsText}>Route coordinates awaiting dispatch update</Text>
        ) : null}

        {toValidLatLng(riderLat, riderLng) || riderLastUpdatedAt ? (
          <View style={styles.gpsPill}>
            <Text style={styles.gpsPillText}>
              {typeof riderAccuracyMeters === "number" ? `GPS ±${Math.round(riderAccuracyMeters)}m` : "GPS Live"}
              {riderLastUpdatedAt ? ` · ${new Date(riderLastUpdatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
            </Text>
          </View>
        ) : null}

        <View style={styles.eta}>
          <Compass size={13} color={colors.muted} />
          <Text style={styles.etaText}>
            {typeof distanceKm === "number" ? `${distanceKm.toFixed(1)} km` : "— km"} ·{" "}
            {typeof durationMins === "number" ? `~${Math.round(durationMins)} mins` : "ETA pending"}
          </Text>
        </View>
      </View>

      <View style={styles.footer}>
        <View style={styles.target}>
          <View style={styles.targetLabel}>
            <MapPin size={12} color={colors.muted} />
            <Text style={styles.targetText}>TARGET: {targetName}</Text>
          </View>
          <Text numberOfLines={1} style={styles.address}>{destination}</Text>
        </View>
        <Pressable accessibilityRole="button" onPress={() => void openMaps()} style={({ pressed }) => [styles.navigate, pressed && { opacity: 0.8 }]}>
          <Navigation size={13} color={colors.black} />
          <Text style={styles.navigateText}>Navigate</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { overflow: "hidden", borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  warningBar: { flexDirection: "row", alignItems: "center", gap: 6, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "rgba(245, 158, 11, 0.14)", borderBottomWidth: 1, borderBottomColor: "rgba(245, 158, 11, 0.3)" },
  warningText: { flex: 1, color: "#fbbf24", fontSize: 10 },
  canvas: { height: 174, overflow: "hidden", alignItems: "center", justifyContent: "center", backgroundColor: "rgba(255,255,255,0.02)" },
  mapBadge: { position: "absolute", left: 10, top: 10, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: "rgba(0,0,0,0.62)", borderWidth: 1, borderColor: colors.borderStrong },
  mapLive: { width: 6, height: 6, borderRadius: 3, backgroundColor: "#10b981" },
  mapBadgeText: { color: colors.foreground, fontSize: 9, fontWeight: "600" },
  noCoordsText: { color: colors.muted, fontSize: 11, textAlign: "center", paddingHorizontal: 16 },
  gpsPill: { position: "absolute", left: 9, bottom: 9, borderRadius: 10, paddingHorizontal: 8, paddingVertical: 5, backgroundColor: "rgba(0,0,0,0.7)", borderWidth: 1, borderColor: colors.border },
  gpsPillText: { color: "#d4d4d8", fontSize: 9 },
  eta: { position: "absolute", right: 9, bottom: 9, flexDirection: "row", alignItems: "center", gap: 6, borderRadius: 10, paddingHorizontal: 9, paddingVertical: 7, backgroundColor: "rgba(0,0,0,0.7)", borderWidth: 1, borderColor: colors.border },
  etaText: { color: colors.foreground, fontSize: 9, fontWeight: "600" },
  footer: { flexDirection: "row", alignItems: "center", gap: 12, padding: 12, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: "rgba(255,255,255,0.02)" },
  target: { flex: 1, gap: 5 },
  targetLabel: { flexDirection: "row", alignItems: "center", gap: 5 },
  targetText: { color: "#d4d4d8", fontSize: 8, fontWeight: "700", letterSpacing: 0.5 },
  address: { color: colors.muted, fontSize: 9 },
  navigate: { minHeight: 37, flexDirection: "row", alignItems: "center", gap: 7, borderRadius: 11, paddingHorizontal: 12, backgroundColor: colors.white },
  navigateText: { color: colors.black, fontSize: 10, fontWeight: "700" },
});
