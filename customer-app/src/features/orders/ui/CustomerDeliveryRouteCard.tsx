"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { Layers, MapPin, Navigation } from "lucide-react";
import {
  getBrowserGoogleMapsKey,
  loadGoogleMapsBrowserApi,
  type GoogleMapInstance,
  type GoogleOverlayInstance,
} from "@/lib/googleMaps";
import type { SellerOrder } from "../api/orderApi";

type DeliveryInfo = NonNullable<SellerOrder["delivery"]>;

interface CustomerDeliveryRouteCardProps {
  delivery: DeliveryInfo;
}

interface LatLng {
  lat: number;
  lng: number;
}

const GOOGLE_MAPS_KEY = getBrowserGoogleMapsKey();

function isValidCoord(lat?: number | null, lng?: number | null): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function decodePolyline(encoded?: string | null): LatLng[] {
  if (!encoded) return [];
  const pts: LatLng[] = [];
  let idx = 0;
  let lat = 0;
  let lng = 0;
  while (idx < encoded.length) {
    let shift = 0;
    let res = 0;
    let b = 0;
    do {
      b = encoded.charCodeAt(idx++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && idx < encoded.length);
    lat += res & 1 ? ~(res >> 1) : res >> 1;

    shift = 0;
    res = 0;
    do {
      b = encoded.charCodeAt(idx++) - 63;
      res |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && idx < encoded.length);
    lng += res & 1 ? ~(res >> 1) : res >> 1;

    pts.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }
  return pts;
}

export function CustomerDeliveryRouteCard({
  delivery,
}: CustomerDeliveryRouteCardProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<GoogleMapInstance | null>(null);
  const overlaysRef = useRef<GoogleOverlayInstance[]>([]);
  const [mapType, setMapType] = useState<"roadmap" | "hybrid">("roadmap");
  const [mapError, setMapError] = useState<string | null>(
    GOOGLE_MAPS_KEY ? null : "Map preview requires NEXT_PUBLIC_GOOGLE_MAPS_API_KEY."
  );

  const rider = delivery.deliveryPartner;
  const decodedPoints = useMemo(
    () => decodePolyline(delivery.routePolyline),
    [delivery.routePolyline]
  );

  const hasCoords =
    isValidCoord(delivery.pickupLat, delivery.pickupLng) ||
    isValidCoord(delivery.dropoffLat, delivery.dropoffLng) ||
    isValidCoord(rider?.currentLat, rider?.currentLng);

  useEffect(() => {
    if (!GOOGLE_MAPS_KEY || !hasCoords || !containerRef.current) return;
    let cancelled = false;

    loadGoogleMapsBrowserApi()
      .then((g) => {
        if (cancelled || !containerRef.current) return;
        const center = isValidCoord(rider?.currentLat, rider?.currentLng)
          ? { lat: rider!.currentLat!, lng: rider!.currentLng! }
          : isValidCoord(delivery.dropoffLat, delivery.dropoffLng)
            ? { lat: delivery.dropoffLat!, lng: delivery.dropoffLng! }
            : { lat: delivery.pickupLat!, lng: delivery.pickupLng! };

        if (!mapRef.current) {
          mapRef.current = new g.maps.Map(containerRef.current, {
            center,
            zoom: 14,
            mapTypeId: mapType,
            disableDefaultUI: true,
            zoomControl: true,
          });
        }

        const map = mapRef.current;
        map.setMapTypeId(mapType);

        overlaysRef.current.forEach((o) => o.setMap(null));
        overlaysRef.current = [];

        const bounds = new g.maps.LatLngBounds();
        let count = 0;

        if (isValidCoord(delivery.pickupLat, delivery.pickupLng)) {
          const pos = { lat: delivery.pickupLat!, lng: delivery.pickupLng! };
          bounds.extend(pos);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: pos,
              title: "Pickup Store",
              label: { text: "S", color: "#fff", fontWeight: "700" },
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 9,
                fillColor: "#ea580c",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
              },
            })
          );
        }

        if (isValidCoord(delivery.dropoffLat, delivery.dropoffLng)) {
          const pos = { lat: delivery.dropoffLat!, lng: delivery.dropoffLng! };
          bounds.extend(pos);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: pos,
              title: "Your Delivery Location",
              label: { text: "H", color: "#fff", fontWeight: "700" },
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 9,
                fillColor: "#16a34a",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
              },
            })
          );
        }

        if (isValidCoord(rider?.currentLat, rider?.currentLng)) {
          const pos = { lat: rider!.currentLat!, lng: rider!.currentLng! };
          bounds.extend(pos);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: pos,
              title: `${rider!.firstName} (Delivery Partner)`,
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 8,
                fillColor: "#2563eb",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2.5,
              },
            })
          );
        }

        if (decodedPoints.length >= 2) {
          decodedPoints.forEach((pt) => bounds.extend(pt));
          count += decodedPoints.length;
          overlaysRef.current.push(
            new g.maps.Polyline({
              map,
              path: decodedPoints,
              strokeColor: "#2563eb",
              strokeOpacity: 0.9,
              strokeWeight: 4,
            })
          );
        }

        if (count > 1) {
          map.fitBounds(bounds, 36);
        }
        setMapError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setMapError(
            err instanceof Error ? err.message : "Map preview unavailable"
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    hasCoords,
    mapType,
    delivery.pickupLat,
    delivery.pickupLng,
    delivery.dropoffLat,
    delivery.dropoffLng,
    rider?.currentLat,
    rider?.currentLng,
    decodedPoints,
  ]);

  if (!hasCoords) return null;

  return (
    <div className="mx-3 sm:mx-4 mb-3 sm:mb-4 rounded-xl border border-border bg-muted/20 overflow-hidden">
      <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-border text-[11px]">
        <div className="flex items-center gap-2 flex-wrap">
          <Navigation className="h-3.5 w-3.5 text-primary" />
          <span className="font-semibold text-foreground">
            Delivery Route • {delivery.status}
          </span>
          {typeof delivery.distanceKm === "number" && (
            <span className="text-muted-foreground">
              {delivery.distanceKm.toFixed(1)} km
            </span>
          )}
          {typeof delivery.estimatedDurationMins === "number" && (
            <span className="text-emerald-500 font-semibold">
              ~{Math.round(delivery.estimatedDurationMins)} mins ETA
            </span>
          )}
        </div>
        {!mapError && (
          <button
            type="button"
            onClick={() =>
              setMapType((prev) => (prev === "roadmap" ? "hybrid" : "roadmap"))
            }
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-border bg-background text-[10px] hover:bg-muted"
          >
            <Layers className="h-3 w-3" />
            {mapType === "roadmap" ? "Satellite" : "Map"}
          </button>
        )}
      </div>

      {!mapError ? (
        <div ref={containerRef} className="w-full h-44 bg-zinc-900" />
      ) : (
        <div className="p-3 text-[11px] text-muted-foreground flex items-center gap-2">
          <MapPin className="h-3.5 w-3.5 shrink-0" />
          <span>{mapError}</span>
        </div>
      )}

      {rider && (
        <div className="px-3 py-2 border-t border-border text-[10px] sm:text-xs flex flex-wrap items-center justify-between gap-2 text-muted-foreground">
          <span>
            Rider: <strong className="text-foreground">{rider.firstName} {rider.lastName}</strong>
            {typeof rider.lastLocationAccuracyMeters === "number"
              ? ` (±${Math.round(rider.lastLocationAccuracyMeters)}m)`
              : ""}
          </span>
          <span>
            {rider.lastLocationUpdatedAt
              ? `Last updated ${new Date(rider.lastLocationUpdatedAt).toLocaleTimeString()}`
              : "Waiting for live GPS"}
          </span>
        </div>
      )}
    </div>
  );
}
