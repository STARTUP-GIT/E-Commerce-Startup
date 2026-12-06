"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle,
  ExternalLink,
  Layers,
  MapPin,
  RefreshCw,
} from "lucide-react";
import { Dialog } from "@/shared/components/Dialog";
import { Button } from "@/shared/components/Button";
import { Badge } from "@/shared/components/Badge";
import { deliveryApi } from "../api/deliveryApi";
import {
  ATLAS_DARK_MAP_STYLES,
  decodeEncodedPolyline,
  getBrowserGoogleMapsKey,
  loadGoogleMapsBrowserApi,
  resetGoogleMapsLoader,
} from "@/lib/googleMaps";

interface AdminDeliveryRouteModalProps {
  job: { id: string; trackingNumber?: string | null } | null;
  isOpen: boolean;
  onClose: () => void;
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

export function AdminDeliveryRouteModal({
  job,
  isOpen,
  onClose,
}: AdminDeliveryRouteModalProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);

  const [mapType, setMapType] = useState<"roadmap" | "hybrid">("roadmap");
  const [mapLoadAttempt, setMapLoadAttempt] = useState(0);
  const [mapError, setMapError] = useState<string | null>(
    GOOGLE_MAPS_KEY
      ? null
      : "NEXT_PUBLIC_GOOGLE_MAPS_API_KEY not configured for interactive preview."
  );

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-delivery-route", job?.id],
    queryFn: () => deliveryApi.getJobRoute(job!.id),
    enabled: isOpen && Boolean(job?.id),
    refetchInterval: isOpen ? 15000 : false,
  });

  const route = data?.route;
  const decodedPoints = useMemo(
    () => (route?.polyline ? decodeEncodedPolyline(route.polyline) : []),
    [route?.polyline]
  );

  useEffect(() => {
    if (!isOpen || !GOOGLE_MAPS_KEY || !containerRef.current) return;
    let cancelled = false;

    loadGoogleMapsBrowserApi()
      .then((g) => {
        if (cancelled || !containerRef.current) return;
        const hasAnyPoint =
          isValidCoord(route?.pickupLat, route?.pickupLng) ||
          isValidCoord(route?.dropoffLat, route?.dropoffLng) ||
          isValidCoord(route?.riderLat, route?.riderLng);
        const center = isValidCoord(route?.pickupLat, route?.pickupLng)
          ? { lat: route.pickupLat, lng: route.pickupLng }
          : isValidCoord(route?.dropoffLat, route?.dropoffLng)
            ? { lat: route.dropoffLat, lng: route.dropoffLng }
            : isValidCoord(route?.riderLat, route?.riderLng)
              ? { lat: route.riderLat, lng: route.riderLng }
              : { lat: 20.5937, lng: 78.9629 };

        if (!mapRef.current) {
          mapRef.current = new g.maps.Map(containerRef.current, {
            center,
            zoom: hasAnyPoint ? 14 : 5,
            mapTypeId: mapType,
            styles: mapType === "roadmap" ? ATLAS_DARK_MAP_STYLES : undefined,
            disableDefaultUI: true,
            zoomControl: true,
          });
        }

        const map = mapRef.current;
        map.setMapTypeId(mapType);
        map.setOptions?.({
          styles: mapType === "roadmap" ? ATLAS_DARK_MAP_STYLES : undefined,
        });

        // Clear old overlays
        overlaysRef.current.forEach((ov) => ov.setMap(null));
        overlaysRef.current = [];

        const bounds = new g.maps.LatLngBounds();
        let count = 0;

        if (isValidCoord(route?.pickupLat, route?.pickupLng)) {
          const p = { lat: route.pickupLat, lng: route.pickupLng };
          bounds.extend(p);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: p,
              title: "Pickup",
              label: { text: "P", color: "#fff", fontWeight: "700" },
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 10,
                fillColor: "#ea580c",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
              },
            })
          );
        }

        if (isValidCoord(route?.dropoffLat, route?.dropoffLng)) {
          const d = { lat: route.dropoffLat, lng: route.dropoffLng };
          bounds.extend(d);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: d,
              title: "Dropoff",
              label: { text: "D", color: "#fff", fontWeight: "700" },
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 10,
                fillColor: "#16a34a",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
              },
            })
          );
        }

        if (isValidCoord(route?.riderLat, route?.riderLng)) {
          const r = { lat: route.riderLat, lng: route.riderLng };
          bounds.extend(r);
          count++;
          overlaysRef.current.push(
            new g.maps.Marker({
              map,
              position: r,
              title: "Live Rider Location",
              icon: {
                path: g.maps.SymbolPath.CIRCLE,
                scale: 8,
                fillColor: "#2563eb",
                fillOpacity: 1,
                strokeColor: "#fff",
                strokeWeight: 2,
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
              strokeColor: "#3b82f6",
              strokeOpacity: 0.9,
              strokeWeight: 5,
            })
          );
        }

        if (
          Array.isArray(route?.snappedRiderPath) &&
          route.snappedRiderPath.length >= 2
        ) {
          overlaysRef.current.push(
            new g.maps.Polyline({
              map,
              path: route.snappedRiderPath,
              strokeColor: "#14b8a6",
              strokeOpacity: 0.85,
              strokeWeight: 4,
            })
          );
        }

        if (count > 1) {
          map.fitBounds(bounds, 40);
        } else if (count === 1) {
          map.setCenter(center);
          map.setZoom(15);
        }
        setMapError(null);
      })
      .catch((err) => {
        if (!cancelled) {
          setMapError(
            err instanceof Error ? err.message : "Failed to initialize map"
          );
        }
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, mapType, route, decodedPoints, mapLoadAttempt]);

  useEffect(() => {
    if (!isOpen) {
      overlaysRef.current.forEach((ov) => ov.setMap(null));
      overlaysRef.current = [];
      mapRef.current = null;
    }
  }, [isOpen]);

  return (
    <Dialog
      isOpen={isOpen}
      onClose={onClose}
      title={`Delivery Route #${job?.trackingNumber || job?.id?.slice(0, 8) || ""}`}
      description="Routes API path, two-wheeler mode, and live rider telemetry"
    >
      <div className="space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {route?.stage && (
              <Badge variant="outline" className="text-[10px]">
                {route.stage}
              </Badge>
            )}
            {route?.travelModeUsed && (
              <Badge variant="outline" className="text-[10px] text-emerald-300 border-emerald-500/40">
                {route.travelModeUsed}
              </Badge>
            )}
            {typeof route?.distanceKm === "number" && (
              <span className="text-white/80 font-semibold">
                {route.isEstimatedFallback
                  ? `Estimated (${route.distanceKm.toFixed(1)} km straight-line fallback)`
                  : `${Number(route.roadDistanceKm ?? route.distanceKm).toFixed(1)} km (road)`}
              </span>
            )}
            {typeof route?.durationMins === "number" && (
              <span className="text-emerald-400 font-semibold">
                ~{Math.round(route.durationMins)} mins ETA
              </span>
            )}
            {route?.routeDescription && (
              <span className="text-white/50">via {route.routeDescription}</span>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            {!mapError && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 px-2 text-[10px]"
                onClick={() =>
                  setMapType((prev) =>
                    prev === "roadmap" ? "hybrid" : "roadmap"
                  )
                }
              >
                <Layers className="h-3 w-3 mr-1" />
                {mapType === "roadmap" ? "Satellite" : "Map"}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              className="h-7 px-2 text-[10px]"
              onClick={() => refetch()}
              disabled={isFetching}
            >
              <RefreshCw
                className={`h-3 w-3 mr-1 ${isFetching ? "animate-spin" : ""}`}
              />
              Refresh
            </Button>
          </div>
        </div>

        {route?.warningMessage && (
          <div className="p-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-300 flex items-center gap-2 text-[11px]">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>{route.warningMessage}</span>
          </div>
        )}

        <div className="h-64 w-full rounded-xl overflow-hidden border border-white/10 bg-slate-950 relative">
          {isLoading ? (
            <div className="w-full h-full flex items-center justify-center text-white/50">
              Loading route...
            </div>
          ) : mapError ? (
            <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center text-white/60 space-y-2">
              <MapPin className="h-6 w-6 text-emerald-400" />
              <p>{mapError}</p>
              {GOOGLE_MAPS_KEY && (
                <Button
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-[10px]"
                  onClick={() => {
                    resetGoogleMapsLoader();
                    setMapError(null);
                    setMapLoadAttempt((n) => n + 1);
                  }}
                >
                  Retry Map
                </Button>
              )}
              {isValidCoord(route?.pickupLat, route?.pickupLng) && (
                <p className="text-[11px] font-mono">
                  Pickup: {route.pickupLat.toFixed(5)}, {route.pickupLng.toFixed(5)}
                </p>
              )}
              {isValidCoord(route?.dropoffLat, route?.dropoffLng) && (
                <p className="text-[11px] font-mono">
                  Dropoff: {route.dropoffLat.toFixed(5)},{" "}
                  {route.dropoffLng.toFixed(5)}
                </p>
              )}
            </div>
          ) : (
            <div ref={containerRef} className="w-full h-full" />
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white/[0.03] border border-white/10 rounded-xl p-2.5">
          <div>
            <span className="text-white/50 block">Pickup Snapshot</span>
            <p className="text-white/85 text-[11px] line-clamp-2">
              {route?.pickupAddress || "Stored snapshot unavailable"}
            </p>
            {isValidCoord(route?.pickupLat, route?.pickupLng) && (
              <span className="text-white/50 font-mono text-[10px]">
                {route.pickupLat.toFixed(6)}, {route.pickupLng.toFixed(6)}
              </span>
            )}
          </div>
          <div>
            <span className="text-white/50 block">Drop-off Snapshot</span>
            <p className="text-white/85 text-[11px] line-clamp-2">
              {route?.dropoffAddress || "Stored snapshot unavailable"}
            </p>
            {isValidCoord(route?.dropoffLat, route?.dropoffLng) && (
              <span className="text-white/50 font-mono text-[10px]">
                {route.dropoffLat.toFixed(6)}, {route.dropoffLng.toFixed(6)}
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-white/[0.03] border border-white/10 rounded-xl p-2.5">
          <div>
            <span className="text-white/50 block">Rider GPS Telemetry</span>
            {isValidCoord(route?.riderLat, route?.riderLng) ? (
              <span className="text-white font-mono">
                {route.riderLat.toFixed(5)}, {route.riderLng.toFixed(5)}
                {typeof route.riderAccuracyMeters === "number"
                  ? ` (±${Math.round(route.riderAccuracyMeters)}m)`
                  : ""}
              </span>
            ) : (
              <span className="text-white/50">No recent rider GPS</span>
            )}
          </div>
          <div>
            <span className="text-white/50 block">Last Location Update</span>
            <span className="text-white">
              {route?.riderLastUpdatedAt
                ? new Date(route.riderLastUpdatedAt).toLocaleString()
                : "Unavailable"}
            </span>
          </div>
        </div>

        {route?.navigationUrl && (
          <div className="flex justify-end">
            <a
              href={route.navigationUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-emerald-400 hover:text-emerald-300 font-semibold"
            >
              Open in Google Maps
              <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </div>
        )}
      </div>
    </Dialog>
  );
}
