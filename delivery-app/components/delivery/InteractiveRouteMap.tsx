"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Compass,
  Layers,
  MapPin,
  Navigation,
  RefreshCw,
} from "lucide-react";

export interface RouteLatLng {
  lat: number;
  lng: number;
}

export interface InteractiveRouteMapProps {
  pickupLat?: number | null;
  pickupLng?: number | null;
  dropoffLat?: number | null;
  dropoffLng?: number | null;
  currentLat?: number | null;
  currentLng?: number | null;
  pickupAddress?: string;
  dropoffAddress?: string;
  distanceKm?: number;
  durationMins?: number;
  navigationUrl?: string;
  stepName?: "TO_PICKUP" | "TO_DROPOFF" | "COMPLETED";
  polyline?: string | null;
  snappedRiderPath?: RouteLatLng[] | null;
  travelModeUsed?: string | null;
  routeStatus?: string | null;
  warningMessage?: string | null;
  riderAccuracyMeters?: number | null;
  riderLastUpdatedAt?: string | null;
}

declare global {
  interface Window {
    google?: any;
    __atlasGoogleMapsLoaderPromise?: Promise<any>;
  }
}

const RAW_BROWSER_MAPS_KEY = (
  process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || ""
).trim();
const GOOGLE_MAPS_BROWSER_KEY =
  !RAW_BROWSER_MAPS_KEY ||
  RAW_BROWSER_MAPS_KEY.toLowerCase().startsWith("your_") ||
  RAW_BROWSER_MAPS_KEY.toLowerCase().includes("your_website_api_key") ||
  RAW_BROWSER_MAPS_KEY.toLowerCase().includes("replace_with")
    ? ""
    : RAW_BROWSER_MAPS_KEY;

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

/**
 * Decodes a Google Encoded Polyline string into lat/lng coordinates.
 */
export function decodeEncodedPolyline(encoded: string): RouteLatLng[] {
  if (!encoded || typeof encoded !== "string") return [];
  const points: RouteLatLng[] = [];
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

    const deltaLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += deltaLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);

    const deltaLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += deltaLng;

    points.push({ lat: lat / 1e5, lng: lng / 1e5 });
  }

  return points;
}

function loadGoogleMapsBrowserApi(apiKey: string): Promise<any> {
  if (typeof window === "undefined") {
    return Promise.reject(new Error("Window unavailable"));
  }
  if (window.google?.maps) {
    return Promise.resolve(window.google);
  }
  if (window.__atlasGoogleMapsLoaderPromise) {
    return window.__atlasGoogleMapsLoaderPromise;
  }

  window.__atlasGoogleMapsLoaderPromise = new Promise<any>(
    (resolve, reject) => {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[data-atlas-google-maps="true"]'
      );
      if (existingScript) {
        existingScript.addEventListener("load", () => {
          if (window.google?.maps) resolve(window.google);
          else reject(new Error("Google Maps loaded without maps namespace"));
        });
        existingScript.addEventListener("error", () =>
          reject(new Error("Failed to load Google Maps JavaScript API"))
        );
        return;
      }

      const script = document.createElement("script");
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(
        apiKey
      )}&v=weekly`;
      script.async = true;
      script.defer = true;
      script.dataset.atlasGoogleMaps = "true";
      script.onload = () => {
        if (window.google?.maps) {
          resolve(window.google);
        } else {
          window.__atlasGoogleMapsLoaderPromise = undefined;
          reject(new Error("Google Maps JavaScript API unavailable after load"));
        }
      };
      script.onerror = () => {
        window.__atlasGoogleMapsLoaderPromise = undefined;
        reject(new Error("Failed to load Google Maps JavaScript API"));
      };
      document.head.appendChild(script);
    }
  );

  return window.__atlasGoogleMapsLoaderPromise;
}

function formatUpdatedAge(timestamp?: string | null): string | null {
  if (!timestamp) return null;
  const ms = Date.parse(timestamp);
  if (Number.isNaN(ms)) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function InteractiveRouteMap({
  pickupLat,
  pickupLng,
  dropoffLat,
  dropoffLng,
  currentLat,
  currentLng,
  pickupAddress,
  dropoffAddress,
  distanceKm,
  durationMins,
  navigationUrl,
  stepName = "TO_PICKUP",
  polyline,
  snappedRiderPath,
  travelModeUsed,
  routeStatus,
  warningMessage,
  riderAccuracyMeters,
  riderLastUpdatedAt,
}: InteractiveRouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const pickupMarkerRef = useRef<any>(null);
  const dropoffMarkerRef = useRef<any>(null);
  const riderMarkerRef = useRef<any>(null);
  const routePolylineRef = useRef<any>(null);
  const snappedPolylineRef = useRef<any>(null);
  const hasFittedBoundsRef = useRef(false);

  const [mapType, setMapType] = useState<"roadmap" | "hybrid">("roadmap");
  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(
    GOOGLE_MAPS_BROWSER_KEY
      ? null
      : "Maps preview key missing (NEXT_PUBLIC_GOOGLE_MAPS_API_KEY). Use Navigation below."
  );

  const decodedRoutePoints = useMemo(
    () => (polyline ? decodeEncodedPolyline(polyline) : []),
    [polyline]
  );

  const hasPickup = isValidCoord(pickupLat, pickupLng);
  const hasDropoff = isValidCoord(dropoffLat, dropoffLng);
  const hasRider = isValidCoord(currentLat, currentLng);

  const effectiveNavUrl = useMemo(() => {
    if (navigationUrl) return navigationUrl;
    const targetLat = stepName === "TO_PICKUP" ? pickupLat : dropoffLat;
    const targetLng = stepName === "TO_PICKUP" ? pickupLng : dropoffLng;
    if (isValidCoord(targetLat, targetLng)) {
      const mode =
        travelModeUsed === "TWO_WHEELER" ? "two-wheeler" : "driving";
      return `https://www.google.com/maps/dir/?api=1&destination=${targetLat},${targetLng}&travelmode=${mode}`;
    }
    return undefined;
  }, [
    navigationUrl,
    stepName,
    pickupLat,
    pickupLng,
    dropoffLat,
    dropoffLng,
    travelModeUsed,
  ]);

  const fitMapBounds = () => {
    const map = mapRef.current;
    if (!map || !window.google?.maps) return;

    const bounds = new window.google.maps.LatLngBounds();
    let count = 0;

    if (hasPickup) {
      bounds.extend({ lat: pickupLat!, lng: pickupLng! });
      count++;
    }
    if (hasDropoff) {
      bounds.extend({ lat: dropoffLat!, lng: dropoffLng! });
      count++;
    }
    if (hasRider) {
      bounds.extend({ lat: currentLat!, lng: currentLng! });
      count++;
    }
    for (const pt of decodedRoutePoints) {
      bounds.extend(pt);
      count++;
    }

    if (count > 1) {
      map.fitBounds(bounds, { top: 48, right: 48, bottom: 56, left: 48 });
    } else if (count === 1) {
      const singleCenter = hasRider
        ? { lat: currentLat!, lng: currentLng! }
        : hasPickup
          ? { lat: pickupLat!, lng: pickupLng! }
          : { lat: dropoffLat!, lng: dropoffLng! };
      map.setCenter(singleCenter);
      map.setZoom(15);
    }
  };

  useEffect(() => {
    if (!GOOGLE_MAPS_BROWSER_KEY) return;
    let cancelled = false;
    let resizeObserver: ResizeObserver | null = null;

    loadGoogleMapsBrowserApi(GOOGLE_MAPS_BROWSER_KEY)
      .then((g) => {
        if (cancelled || !containerRef.current) return;

        const hasAnyPoint = hasPickup || hasDropoff || hasRider;
        const initialCenter = hasPickup
          ? { lat: pickupLat!, lng: pickupLng! }
          : hasDropoff
            ? { lat: dropoffLat!, lng: dropoffLng! }
            : hasRider
              ? { lat: currentLat!, lng: currentLng! }
              : { lat: 20.5937, lng: 78.9629 };

        if (!mapRef.current) {
          mapRef.current = new g.maps.Map(containerRef.current, {
            center: initialCenter,
            zoom: hasAnyPoint ? 14 : 5,
            mapTypeId: mapType,
            disableDefaultUI: true,
            zoomControl: true,
            fullscreenControl: false,
            streetViewControl: false,
            gestureHandling: "greedy",
          });
        }

        resizeObserver = new ResizeObserver(() => {
          if (mapRef.current) {
            g.maps.event.trigger(mapRef.current, "resize");
          }
        });
        resizeObserver.observe(containerRef.current);

        setMapError(null);
        setMapReady(true);
      })
      .catch((err) => {
        if (!cancelled) {
          setMapError(
            err instanceof Error ? err.message : "Unable to load Google Maps"
          );
        }
      });

    return () => {
      cancelled = true;
      resizeObserver?.disconnect();
    };
    // Initialize map container once when key is present
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!mapReady || !mapRef.current) return;
    mapRef.current.setMapTypeId(mapType);
  }, [mapType, mapReady]);

  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google?.maps) return;
    const g = window.google;
    const map = mapRef.current;

    if (hasPickup) {
      const pos = { lat: pickupLat!, lng: pickupLng! };
      if (!pickupMarkerRef.current) {
        pickupMarkerRef.current = new g.maps.Marker({
          map,
          position: pos,
          title: pickupAddress ? `Pickup: ${pickupAddress}` : "Pickup",
          label: { text: "P", color: "#ffffff", fontWeight: "700" },
          icon: {
            path: g.maps.SymbolPath.CIRCLE,
            scale: 11,
            fillColor: "#ea580c",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
        });
      } else {
        pickupMarkerRef.current.setPosition(pos);
        pickupMarkerRef.current.setMap(map);
      }
    } else if (pickupMarkerRef.current) {
      pickupMarkerRef.current.setMap(null);
    }

    if (hasDropoff) {
      const pos = { lat: dropoffLat!, lng: dropoffLng! };
      if (!dropoffMarkerRef.current) {
        dropoffMarkerRef.current = new g.maps.Marker({
          map,
          position: pos,
          title: dropoffAddress ? `Dropoff: ${dropoffAddress}` : "Dropoff",
          label: { text: "D", color: "#ffffff", fontWeight: "700" },
          icon: {
            path: g.maps.SymbolPath.CIRCLE,
            scale: 11,
            fillColor: "#16a34a",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2,
          },
        });
      } else {
        dropoffMarkerRef.current.setPosition(pos);
        dropoffMarkerRef.current.setMap(map);
      }
    } else if (dropoffMarkerRef.current) {
      dropoffMarkerRef.current.setMap(null);
    }

    if (hasRider) {
      const pos = { lat: currentLat!, lng: currentLng! };
      if (!riderMarkerRef.current) {
        riderMarkerRef.current = new g.maps.Marker({
          map,
          position: pos,
          title: "Rider current location",
          icon: {
            path: g.maps.SymbolPath.CIRCLE,
            scale: 9,
            fillColor: "#2563eb",
            fillOpacity: 1,
            strokeColor: "#ffffff",
            strokeWeight: 2.5,
          },
          zIndex: 10,
        });
      } else {
        riderMarkerRef.current.setPosition(pos);
        riderMarkerRef.current.setMap(map);
      }
    } else if (riderMarkerRef.current) {
      riderMarkerRef.current.setMap(null);
    }

    if (routePolylineRef.current) {
      routePolylineRef.current.setMap(null);
      routePolylineRef.current = null;
    }

    if (decodedRoutePoints.length >= 2) {
      const strokeColor =
        stepName === "COMPLETED"
          ? "#16a34a"
          : stepName === "TO_PICKUP"
            ? "#ea580c"
            : "#2563eb";
      routePolylineRef.current = new g.maps.Polyline({
        map,
        path: decodedRoutePoints,
        geodesic: true,
        strokeColor,
        strokeOpacity: 0.9,
        strokeWeight: 5,
      });
    }

    if (snappedPolylineRef.current) {
      snappedPolylineRef.current.setMap(null);
      snappedPolylineRef.current = null;
    }

    if (snappedRiderPath && snappedRiderPath.length >= 2) {
      snappedPolylineRef.current = new g.maps.Polyline({
        map,
        path: snappedRiderPath,
        geodesic: true,
        strokeColor: "#0d9488",
        strokeOpacity: 0.85,
        strokeWeight: 4,
      });
    }

    if (!hasFittedBoundsRef.current) {
      fitMapBounds();
      hasFittedBoundsRef.current = true;
    }
  });

  const lastUpdatedLabel = formatUpdatedAge(riderLastUpdatedAt);
  const modeLabel =
    travelModeUsed === "TWO_WHEELER"
      ? "Two-Wheeler Route"
      : travelModeUsed === "DRIVE"
        ? "Drive Fallback"
        : travelModeUsed === "STRAIGHT_LINE_FALLBACK"
          ? "Estimated Distance"
          : null;

  return (
    <div className="bg-slate-900 rounded-2xl overflow-hidden shadow-lg border border-slate-700/60 text-white">
      {/* Compact Route Summary Header */}
      <div className="px-4 py-3 bg-slate-950/80 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-slate-200">
            <Compass className="h-4 w-4 text-emerald-400" />
            <span>
              {stepName === "TO_PICKUP"
                ? "Route to Pickup"
                : stepName === "TO_DROPOFF"
                  ? "Route to Customer"
                  : "Delivery Completed"}
            </span>
          </div>
          {modeLabel && (
            <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 border border-slate-700">
              {modeLabel}
            </span>
          )}
          {typeof distanceKm === "number" && (
            <span className="text-xs font-semibold text-white bg-slate-800 px-2 py-0.5 rounded-md">
              {distanceKm.toFixed(1)} km
            </span>
          )}
          {typeof durationMins === "number" && (
            <span className="text-xs font-semibold text-emerald-300 bg-emerald-950/60 px-2 py-0.5 rounded-md border border-emerald-800/60">
              ~{Math.max(1, Math.round(durationMins))} mins ETA
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {mapReady && (
            <>
              <button
                type="button"
                onClick={() =>
                  setMapType((prev) =>
                    prev === "roadmap" ? "hybrid" : "roadmap"
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition"
                title="Toggle Map / Satellite"
              >
                <Layers className="h-3.5 w-3.5" />
                {mapType === "roadmap" ? "Satellite" : "Map"}
              </button>
              <button
                type="button"
                onClick={fitMapBounds}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 transition"
                title="Recenter route"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Fit
              </button>
            </>
          )}
          {effectiveNavUrl && (
            <a
              href={effectiveNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white transition"
            >
              <Navigation className="h-3.5 w-3.5" />
              Navigate
            </a>
          )}
        </div>
      </div>

      {/* Warning banner when route API falls back or unavailable */}
      {(warningMessage || routeStatus === "UNAVAILABLE") && (
        <div className="px-4 py-2 bg-amber-950/70 border-b border-amber-700/50 text-amber-200 text-xs flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>
            {warningMessage ||
              "Road route unavailable for this leg; showing direct coordinates."}
          </span>
        </div>
      )}

      {/* Map Canvas or Honest Fallback */}
      <div className="relative w-full h-64 sm:h-72 bg-slate-900">
        {!mapError ? (
          <div ref={containerRef} className="w-full h-full" />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-5 text-center space-y-3 bg-slate-900/95">
            <MapPin className="h-8 w-8 text-emerald-400" />
            <p className="text-xs text-slate-300 max-w-md">{mapError}</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] text-slate-400 w-full max-w-md">
              {hasPickup && (
                <div className="bg-slate-800/80 rounded-lg p-2 text-left">
                  <span className="text-orange-400 font-semibold">Pickup:</span>{" "}
                  {pickupLat!.toFixed(5)}, {pickupLng!.toFixed(5)}
                </div>
              )}
              {hasDropoff && (
                <div className="bg-slate-800/80 rounded-lg p-2 text-left">
                  <span className="text-emerald-400 font-semibold">Dropoff:</span>{" "}
                  {dropoffLat!.toFixed(5)}, {dropoffLng!.toFixed(5)}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Compact non-obscuring rider GPS freshness pill */}
        {(hasRider || lastUpdatedLabel || typeof riderAccuracyMeters === "number") && (
          <div className="absolute bottom-2.5 left-2.5 bg-slate-950/85 backdrop-blur-sm border border-slate-700/80 rounded-lg px-2.5 py-1 text-[11px] text-slate-200 flex items-center gap-2 pointer-events-none">
            <span className="h-2 w-2 rounded-full bg-blue-400 inline-block" />
            <span>
              {hasRider ? "Rider GPS active" : "Waiting for GPS"}
              {typeof riderAccuracyMeters === "number"
                ? ` • ±${Math.round(riderAccuracyMeters)}m`
                : ""}
              {lastUpdatedLabel ? ` • ${lastUpdatedLabel}` : ""}
            </span>
          </div>
        )}
      </div>

      {/* Pickup & Dropoff Labels Footer */}
      {(pickupAddress || dropoffAddress) && (
        <div className="px-4 py-2.5 bg-slate-950/70 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
          <div className="truncate text-slate-300">
            <span className="font-bold text-orange-400 mr-1.5">P</span>
            {pickupAddress ||
              (hasPickup
                ? `${pickupLat!.toFixed(5)}, ${pickupLng!.toFixed(5)}`
                : "Pickup coordinates pending")}
          </div>
          <div className="truncate text-slate-300">
            <span className="font-bold text-emerald-400 mr-1.5">D</span>
            {dropoffAddress ||
              (hasDropoff
                ? `${dropoffLat!.toFixed(5)}, ${dropoffLng!.toFixed(5)}`
                : "Dropoff coordinates pending")}
          </div>
        </div>
      )}
    </div>
  );
}
