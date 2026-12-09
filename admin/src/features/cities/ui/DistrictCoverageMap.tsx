"use client";

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ATLAS_DARK_MAP_STYLES,
  type GoogleMapInstance,
  loadGoogleMapsBrowserApi,
} from '@/lib/googleMaps';
import { cityApi } from '../api/cityApi';
import { Button } from '@/shared/components/Button';
import { Badge } from '@/shared/components/Badge';
import { Input } from '@/shared/components/Input';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  MapPin,
  PenTool,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from 'lucide-react';

export interface LatLngPoint {
  lat: number;
  lng: number;
}

interface ServiceAreaItem {
  id: string;
  name: string;
  cityTownId?: string | null;
  postalCodes?: string[];
  boundaries?: any;
  isActive: boolean;
  deliveryEligible: boolean;
  effectiveIsActive?: boolean;
  effectiveReason?: string;
  parentTownName?: string | null;
}

interface UnconfiguredRequestPin {
  id: string;
  locality?: string | null;
  road?: string | null;
  address?: string | null;
  city?: string | null;
  district?: string | null;
  postalCode?: string | null;
  latitude?: number | string | null;
  longitude?: number | string | null;
  occurrenceCount?: number;
  requestType?: string;
  source?: string;
}

interface DistrictCoverageMapProps {
  districtId: string;
  districtName: string;
  stateName: string;
  isDistrictActive: boolean;
  isParentStateActive: boolean;
  serviceAreas: ServiceAreaItem[];
  cityTowns?: Array<{ id: string; name: string; displayName?: string }>;
  overlappingPostalCodes?: Array<{ postalCode: string; areas: string[] }>;
  overlappingBoundaries?: Array<{ areaA: string; areaB: string; areaAId: string; areaBId: string }>;
  unconfiguredRequests?: UnconfiguredRequestPin[];
  onSaveBoundary: (payload: {
    areaId: string;
    boundaries: any | null;
    reason?: string;
  }) => Promise<void>;
  onCreateAreaWithBoundary?: (payload: {
    name: string;
    cityTownId?: string;
    postalCodes?: string;
    boundaries: any | null;
    reason?: string;
  }) => Promise<any>;
  onToggleAreaStatus?: (areaId: string, isActive: boolean) => Promise<void>;
  onSelectUnconfiguredPin?: (req: UnconfiguredRequestPin) => void;
  isSavingBoundary?: boolean;
}

function parsePolygonFromBoundaries(boundaries: any): LatLngPoint[] {
  if (!boundaries || typeof boundaries !== 'object') return [];
  const rawRing = boundaries.polygon || boundaries.coordinates || boundaries.geoJson?.coordinates?.[0] || [];
  if (!Array.isArray(rawRing)) return [];
  return rawRing
    .map((pt: any) => {
      if (Array.isArray(pt) && pt.length >= 2) {
        const lng = Number(pt[0]);
        const lat = Number(pt[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      } else if (pt && typeof pt === 'object') {
        const lat = Number(pt.lat ?? pt.latitude);
        const lng = Number(pt.lng ?? pt.longitude);
        if (Number.isFinite(lat) && Number.isFinite(lng)) return { lat, lng };
      }
      return null;
    })
    .filter(Boolean) as LatLngPoint[];
}

function parseCenterFromBoundaries(boundaries: any): LatLngPoint | null {
  if (!boundaries || typeof boundaries !== 'object') return null;
  const c = boundaries.center || (boundaries.lat !== undefined && boundaries.lng !== undefined ? boundaries : null);
  if (!c) return null;
  const lat = Number(c.lat ?? c.latitude);
  const lng = Number(c.lng ?? c.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  return { lat, lng };
}

export function DistrictCoverageMap({
  districtName,
  stateName,
  isDistrictActive,
  isParentStateActive,
  serviceAreas,
  cityTowns = [],
  overlappingPostalCodes = [],
  overlappingBoundaries = [],
  unconfiguredRequests = [],
  onSaveBoundary,
  onCreateAreaWithBoundary,
  onToggleAreaStatus,
  onSelectUnconfiguredPin,
  isSavingBoundary = false,
}: DistrictCoverageMapProps) {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<GoogleMapInstance | null>(null);
  const overlaysRef = useRef<Array<{ setMap: (m: any) => void }>>([]);

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const [selectedAreaId, setSelectedAreaId] = useState<string>(serviceAreas[0]?.id || '__NEW__');
  const [newZoneName, setNewZoneName] = useState('');
  const [newZoneTownId, setNewZoneTownId] = useState('');
  const [newZonePins, setNewZonePins] = useState('');
  const [editMode, setEditMode] = useState<'POLYGON' | 'CIRCLE'>('POLYGON');
  const [draftPolygon, setDraftPolygon] = useState<LatLngPoint[]>([]);
  const [draftCenter, setDraftCenter] = useState<LatLngPoint | null>(null);
  const [draftRadiusMeters, setDraftRadiusMeters] = useState<number>(2500);
  const [reasonNote, setReasonNote] = useState<string>('');

  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<any[]>([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [probeResult, setProbeResult] = useState<any>(null);
  const [selectedUnconfigured, setSelectedUnconfigured] = useState<UnconfiguredRequestPin | null>(null);

  const isCreatingNew = selectedAreaId === '__NEW__';
  const selectedArea = useMemo(
    () => (isCreatingNew ? null : serviceAreas.find((a) => a.id === selectedAreaId) || null),
    [serviceAreas, selectedAreaId, isCreatingNew]
  );

  // Sync draft editor whenever selected locality changes
  useEffect(() => {
    if (!selectedArea) return;
    const poly = parsePolygonFromBoundaries(selectedArea.boundaries);
    const center = parseCenterFromBoundaries(selectedArea.boundaries);
    const rad = Number(selectedArea.boundaries?.radiusMeters) || 2500;
    setDraftPolygon(poly);
    setDraftCenter(center || (poly[0] ?? null));
    setDraftRadiusMeters(rad);
    setEditMode(poly.length >= 3 ? 'POLYGON' : center ? 'CIRCLE' : 'POLYGON');
  }, [selectedArea]);

  // Keep selectedAreaId valid if list updates
  useEffect(() => {
    if (!selectedAreaId && serviceAreas.length > 0) {
      setSelectedAreaId(serviceAreas[0].id);
    }
  }, [serviceAreas, selectedAreaId]);

  // Load Google Maps browser JS API cleanly
  useEffect(() => {
    let active = true;
    loadGoogleMapsBrowserApi()
      .then((google) => {
        if (!active || !mapContainerRef.current) return;
        const map = new google.maps.Map(mapContainerRef.current, {
          center: { lat: 12.9716, lng: 77.5946 },
          zoom: 11,
          styles: ATLAS_DARK_MAP_STYLES,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: true,
        });
        mapInstanceRef.current = map;
        setMapReady(true);
        setMapError(null);

        // Auto-center on the district via Places Search if no boundary center exists
        const existingCenter = serviceAreas
          .map((a) => parseCenterFromBoundaries(a.boundaries) || parsePolygonFromBoundaries(a.boundaries)[0])
          .find(Boolean);
        if (existingCenter) {
          map.setCenter(existingCenter);
          map.setZoom(13);
        } else {
          cityApi
            .searchPlaces(`${districtName}, ${stateName}, India`)
            .then(async (res: any) => {
              const first = res?.results?.[0];
              if (first?.placeId) {
                const det = await cityApi.getPlaceDetails(first.placeId).catch(() => null);
                if (det?.latitude && det?.longitude && active) {
                  map.setCenter({ lat: det.latitude, lng: det.longitude });
                  map.setZoom(12);
                }
              }
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        if (active) setMapError(err?.message || 'Google Maps unavailable.');
      });

    return () => {
      active = false;
      overlaysRef.current.forEach((o) => o.setMap(null));
      overlaysRef.current = [];
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [districtName, stateName]);

  // Attach map click listener synced with current mode & selected area
  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current || !window.google?.maps) return;
    const gMaps = window.google.maps as any;
    const map = mapInstanceRef.current as any;

    const listener = map.addListener('click', (evt: { latLng?: { lat: () => number; lng: () => number } }) => {
      if (!evt.latLng) return;
      const point = {
        lat: Number(evt.latLng.lat().toFixed(6)),
        lng: Number(evt.latLng.lng().toFixed(6)),
      };
      if (editMode === 'POLYGON') {
        setDraftPolygon((prev) => [...prev, point]);
        setDraftCenter((prev) => prev || point);
      } else {
        setDraftCenter(point);
      }
    });

    return () => {
      if (gMaps.event?.removeListener && listener) {
        gMaps.event.removeListener(listener);
      }
    };
  }, [mapReady, editMode]);

  // Render all district service areas + active draft polygon/circle on Google Maps
  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current || !window.google?.maps) return;
    const gMaps = window.google.maps as any;
    const map = mapInstanceRef.current;

    overlaysRef.current.forEach((o) => o.setMap(null));
    overlaysRef.current = [];

    const bounds = new gMaps.LatLngBounds();
    let hasBounds = false;

    for (const area of serviceAreas) {
      const isSelected = area.id === selectedAreaId;
      const isEffectivelyActive = Boolean(area.effectiveIsActive ?? (isDistrictActive && isParentStateActive && area.isActive));
      const strokeColor = isSelected ? '#c084fc' : isEffectivelyActive ? '#10b981' : area.isActive ? '#f59e0b' : '#ef4444';
      const fillColor = isSelected ? '#a855f7' : isEffectivelyActive ? '#10b981' : area.isActive ? '#f59e0b' : '#ef4444';

      const polyPath = isSelected && editMode === 'POLYGON' && draftPolygon.length > 0
        ? draftPolygon
        : parsePolygonFromBoundaries(area.boundaries);

      if (polyPath.length >= 3) {
        const poly = new gMaps.Polygon({
          paths: polyPath,
          strokeColor,
          strokeOpacity: 0.95,
          strokeWeight: isSelected ? 3 : 2,
          fillColor,
          fillOpacity: isSelected ? 0.28 : 0.14,
          map,
        });
        poly.addListener('click', () => setSelectedAreaId(area.id));
        overlaysRef.current.push(poly);
        polyPath.forEach((pt) => {
          bounds.extend(pt);
          hasBounds = true;
        });
      } else if (polyPath.length > 0 && isSelected) {
        const line = new gMaps.Polyline({
          path: polyPath,
          strokeColor: '#c084fc',
          strokeWeight: 2,
          map,
        });
        overlaysRef.current.push(line);
      }

      const circleCenter = isSelected && editMode === 'CIRCLE' && draftCenter
        ? draftCenter
        : parseCenterFromBoundaries(area.boundaries);
      const radius = isSelected && editMode === 'CIRCLE'
        ? draftRadiusMeters
        : Number(area.boundaries?.radiusMeters) || 0;

      if (circleCenter && radius > 0 && (polyPath.length < 3 || isSelected)) {
        const circle = new gMaps.Circle({
          center: circleCenter,
          radius,
          strokeColor,
          strokeWeight: isSelected ? 2.5 : 1.5,
          fillColor,
          fillOpacity: isSelected ? 0.2 : 0.1,
          map,
        });
        circle.addListener('click', () => setSelectedAreaId(area.id));
        overlaysRef.current.push(circle);
        bounds.extend(circleCenter);
        hasBounds = true;
      }

      const markerPos = circleCenter || polyPath[0];
      if (markerPos) {
        const marker = new gMaps.Marker({
          position: markerPos,
          map,
          title: `${area.name} (${isEffectivelyActive ? 'Active' : area.isActive ? 'Toggle ON / Parent Blocked' : 'Disabled'})`,
          icon: {
            path: gMaps.SymbolPath.CIRCLE,
            scale: isSelected ? 7 : 5,
            fillColor: strokeColor,
            fillOpacity: 1,
            strokeColor: '#0f172a',
            strokeWeight: 2,
          },
        });
        marker.addListener('click', () => setSelectedAreaId(area.id));
        overlaysRef.current.push(marker);
      }
    }

    // Draw draggable vertex markers for active draft polygon
    if (editMode === 'POLYGON' && draftPolygon.length > 0) {
      draftPolygon.forEach((pt, idx) => {
        const vertexMarker = new gMaps.Marker({
          position: pt,
          map,
          draggable: true,
          label: { text: String(idx + 1), color: '#ffffff', fontSize: '10px', fontWeight: '700' },
          icon: {
            path: gMaps.SymbolPath.CIRCLE,
            scale: 9,
            fillColor: '#9333ea',
            fillOpacity: 1,
            strokeColor: '#ffffff',
            strokeWeight: 2,
          },
        });
        vertexMarker.addListener('dragend', () => {
          const newPos = vertexMarker.getPosition();
          if (newPos) {
            setDraftPolygon((prev) =>
              prev.map((p, i) =>
                i === idx ? { lat: Number(newPos.lat().toFixed(6)), lng: Number(newPos.lng().toFixed(6)) } : p
              )
            );
          }
        });
        overlaysRef.current.push(vertexMarker);
      });
    }

    // Draw unconfigured location request pins
    for (const reqPin of unconfiguredRequests) {
      const rLat = reqPin.latitude !== null && reqPin.latitude !== undefined ? Number(reqPin.latitude) : NaN;
      const rLng = reqPin.longitude !== null && reqPin.longitude !== undefined ? Number(reqPin.longitude) : NaN;
      if (!Number.isFinite(rLat) || !Number.isFinite(rLng)) continue;
      const pinMarker = new gMaps.Marker({
        position: { lat: rLat, lng: rLng },
        map,
        title: `Unconfigured: ${reqPin.locality || reqPin.city || reqPin.address || 'Unknown'} (${reqPin.occurrenceCount || 1}x)`,
        icon: {
          path: gMaps.SymbolPath.BACKWARD_CLOSED_ARROW,
          scale: 6,
          fillColor: '#06b6d4',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 1.5,
        },
      });
      pinMarker.addListener('click', () => {
        setSelectedUnconfigured(reqPin);
        map.panTo({ lat: rLat, lng: rLng });
      });
      overlaysRef.current.push(pinMarker);
      bounds.extend({ lat: rLat, lng: rLng });
      hasBounds = true;
    }

    if (hasBounds && !selectedAreaId) {
      map.fitBounds(bounds);
    }
  }, [
    mapReady,
    serviceAreas,
    unconfiguredRequests,
    selectedAreaId,
    editMode,
    draftPolygon,
    draftCenter,
    draftRadiusMeters,
    isDistrictActive,
    isParentStateActive,
  ]);

  const handlePlacesSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeQuery.trim()) return;
    setIsSearchingPlaces(true);
    try {
      const q = placeQuery.toLowerCase().includes(districtName.toLowerCase())
        ? placeQuery.trim()
        : `${placeQuery.trim()}, ${districtName}, ${stateName}`;
      const res = await cityApi.searchPlaces(q);
      setPlaceResults(res?.results || []);
    } catch {
      setPlaceResults([]);
    } finally {
      setIsSearchingPlaces(false);
    }
  };

  const handleSelectPlace = async (place: any) => {
    try {
      let lat = place.latitude;
      let lng = place.longitude;
      let resolvedPlaceId = place.placeId;
      if ((lat === undefined || lng === undefined) && place.placeId) {
        const details = await cityApi.getPlaceDetails(place.placeId);
        const resolved = details?.place || details;
        lat = resolved?.latitude;
        lng = resolved?.longitude;
        resolvedPlaceId = resolved?.placeId || resolvedPlaceId;
      }
      if (typeof lat === 'number' && typeof lng === 'number' && mapInstanceRef.current) {
        mapInstanceRef.current.setCenter({ lat, lng });
        mapInstanceRef.current.setZoom(14);
        setDraftCenter({ lat, lng });

        // Diagnostic serviceability probe at pure coordinate / placeId without forcing expected district
        const diag = await cityApi
          .diagnoseCoverage({
            lat,
            lng,
            placeId: resolvedPlaceId,
          })
          .catch(() => null);
        setProbeResult(diag);
      }
      setPlaceResults([]);
    } catch {
      // Ignore error cleanly
    }
  };

  const handleSave = async () => {
    const centroid =
      draftCenter ||
      (draftPolygon.length > 0
        ? {
            lat: Number((draftPolygon.reduce((s, p) => s + p.lat, 0) / draftPolygon.length).toFixed(6)),
            lng: Number((draftPolygon.reduce((s, p) => s + p.lng, 0) / draftPolygon.length).toFixed(6)),
          }
        : null);

    const boundariesPayload =
      editMode === 'POLYGON' && draftPolygon.length >= 3
        ? {
            polygon: draftPolygon,
            center: centroid,
            radiusMeters: draftRadiusMeters || undefined,
          }
        : centroid
        ? {
            center: centroid,
            radiusMeters: draftRadiusMeters || 2500,
          }
        : null;

    if (isCreatingNew) {
      if (!onCreateAreaWithBoundary || !newZoneName.trim()) return;
      const created = await onCreateAreaWithBoundary({
        name: newZoneName.trim(),
        cityTownId: newZoneTownId || undefined,
        postalCodes: newZonePins.trim() || undefined,
        boundaries: boundariesPayload,
        reason: reasonNote.trim() || undefined,
      });
      setNewZoneName('');
      setNewZoneTownId('');
      setNewZonePins('');
      setReasonNote('');
      if (created?.serviceArea?.id) {
        setSelectedAreaId(created.serviceArea.id);
      }
      return;
    }

    if (!selectedArea) return;
    await onSaveBoundary({
      areaId: selectedArea.id,
      boundaries: boundariesPayload,
      reason: reasonNote.trim() || undefined,
    });
    setReasonNote('');
  };

  const missingBoundaries = serviceAreas.filter((a) => !a.boundaries).length;

  return (
    <div className="space-y-4">
      {/* Top Diagnostic Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02] flex items-center justify-between">
          <span className="text-[11px] text-white/60">Missing Boundaries</span>
          <Badge variant={missingBoundaries > 0 ? 'warning' : 'success'} className="text-[10px]">
            {missingBoundaries} / {serviceAreas.length}
          </Badge>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02] flex items-center justify-between">
          <span className="text-[11px] text-white/60">Overlapping Polygons</span>
          <Badge variant={overlappingBoundaries.length > 0 ? 'warning' : 'success'} className="text-[10px]">
            {overlappingBoundaries.length} pairs
          </Badge>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02] flex items-center justify-between">
          <span className="text-[11px] text-white/60">Unconfigured Pins</span>
          <Badge variant={unconfiguredRequests.length > 0 ? 'warning' : 'secondary'} className="text-[10px]">
            {unconfiguredRequests.length} pending
          </Badge>
        </div>
        <div className="p-3 rounded-xl border border-white/10 bg-white/[0.02] flex flex-wrap items-center gap-2 text-[10px] text-white/60">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-500" /> Live
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-500" /> Blocked
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-500" /> Off
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-cyan-500" /> Unconfigured
        </div>
      </div>

      {selectedUnconfigured && (
        <div className="p-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="space-y-0.5">
            <span className="font-bold text-cyan-200 block">
              Unconfigured Request: {selectedUnconfigured.locality || selectedUnconfigured.city || 'Unknown Location'}
            </span>
            <span className="text-[10px] text-white/70 block">
              {selectedUnconfigured.address || selectedUnconfigured.road || ''} • PIN: {selectedUnconfigured.postalCode || 'N/A'} • {selectedUnconfigured.occurrenceCount || 1} request(s)
            </span>
          </div>
          <div className="flex items-center gap-2">
            {onSelectUnconfiguredPin && (
              <Button type="button" size="sm" variant="outline" className="text-[10px] h-7" onClick={() => onSelectUnconfiguredPin(selectedUnconfigured)}>
                Create / Assign Area
              </Button>
            )}
            <button type="button" onClick={() => setSelectedUnconfigured(null)} className="text-white/50 hover:text-white text-xs px-1">
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Places Search & Diagnostic Probe */}
      <div className="relative">
        <form onSubmit={handlePlacesSearch} className="flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-white/40" />
            <Input
              value={placeQuery}
              onChange={(e) => setPlaceQuery(e.target.value)}
              placeholder={`Search locality, road, or PIN code in ${districtName}...`}
              className="pl-9 text-xs"
            />
          </div>
          <Button type="submit" size="sm" variant="outline" isLoading={isSearchingPlaces}>
            Search Places
          </Button>
        </form>

        {placeResults.length > 0 && (
          <div className="absolute left-0 right-0 mt-1 z-30 rounded-xl border border-white/15 bg-[#12121e] shadow-2xl max-h-48 overflow-y-auto divide-y divide-white/5">
            {placeResults.map((p: any, idx: number) => (
              <button
                key={p.placeId || idx}
                type="button"
                onClick={() => handleSelectPlace(p)}
                className="w-full text-left px-3 py-2 text-xs hover:bg-white/5 transition-colors flex items-center justify-between gap-2"
              >
                <span className="text-white/90 truncate">{p.formattedAddress || p.mainText}</span>
                <span className="text-[10px] text-purple-300 shrink-0">Locate & Check</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {probeResult && (
        <div className="p-2.5 rounded-xl border border-white/10 bg-white/[0.03] flex items-center justify-between text-[11px]">
          <div className="flex items-center gap-2">
            {probeResult.serviceable ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
            )}
            <span className="text-white/85">
              Diagnostic Probe ({probeResult.serviceArea || probeResult.town || probeResult.district}):{' '}
              <strong>{probeResult.status}</strong> — {probeResult.message}
            </span>
          </div>
          <button type="button" onClick={() => setProbeResult(null)} className="text-white/40 hover:text-white text-xs px-1">
            ✕
          </button>
        </div>
      )}

      {/* Map + Boundary Editor Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 rounded-2xl overflow-hidden border border-white/10 bg-[#0a0d16] relative min-h-[360px]">
          <div ref={mapContainerRef} className="w-full h-[380px]" />
          {mapError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0d0d16]/90">
              <AlertTriangle className="h-7 w-7 text-amber-400 mb-2" />
              <p className="text-xs font-bold text-white">{mapError}</p>
              <p className="text-[10px] text-white/50 mt-1">
                Verify NEXT_PUBLIC_GOOGLE_MAPS_API_KEY in admin environment settings.
              </p>
            </div>
          )}
        </div>

        {/* Right Panel: Boundary Definition Controls */}
        <div className="p-4 rounded-2xl border border-white/10 bg-white/[0.02] space-y-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex-1">
              <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block mb-1">
                Target Service Area
              </label>
              <select
                value={selectedAreaId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedAreaId(val);
                  if (val === '__NEW__') {
                    setDraftPolygon([]);
                    setDraftCenter(null);
                  }
                }}
                className="w-full bg-[#14141f] border border-white/15 rounded-xl px-3 py-2 text-xs font-semibold text-white outline-none"
              >
                {serviceAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} {a.parentTownName ? `(${a.parentTownName})` : ''}
                  </option>
                ))}
                {onCreateAreaWithBoundary && (
                  <option value="__NEW__">+ Create New Zone From Map Polygon</option>
                )}
              </select>
            </div>
            {selectedArea && onToggleAreaStatus && (
              <div className="pt-4">
                <Button
                  type="button"
                  size="sm"
                  variant={selectedArea.isActive ? 'outline' : 'default'}
                  className="text-[10px] h-8"
                  onClick={() => onToggleAreaStatus(selectedArea.id, !selectedArea.isActive)}
                >
                  {selectedArea.isActive ? 'Disable' : 'Enable'}
                </Button>
              </div>
            )}
          </div>

          {isCreatingNew && (
            <div className="p-3 rounded-xl border border-purple-500/25 bg-purple-500/5 space-y-2">
              <label className="text-[10px] font-bold text-purple-200 uppercase block">
                New Service Area Details
              </label>
              <Input
                value={newZoneName}
                onChange={(e) => setNewZoneName(e.target.value)}
                placeholder="Zone name (e.g. Vijayanagar North)"
                className="text-xs"
              />
              {cityTowns.length > 0 && (
                <select
                  value={newZoneTownId}
                  onChange={(e) => setNewZoneTownId(e.target.value)}
                  className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
                >
                  <option value="">District Root (No Town)</option>
                  {cityTowns.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.displayName || t.name}
                    </option>
                  ))}
                </select>
              )}
              <Input
                value={newZonePins}
                onChange={(e) => setNewZonePins(e.target.value)}
                placeholder="PIN codes optional (e.g. 570017)"
                className="text-xs"
              />
            </div>
          )}

          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block mb-1">
              Boundary Geometry Mode
            </label>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setEditMode('POLYGON')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                  editMode === 'POLYGON'
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                    : 'bg-white/5 text-white/50 border border-white/10'
                }`}
              >
                <PenTool className="h-3 w-3" /> Polygon ({draftPolygon.length})
              </button>
              <button
                type="button"
                onClick={() => setEditMode('CIRCLE')}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                  editMode === 'CIRCLE'
                    ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40'
                    : 'bg-white/5 text-white/50 border border-white/10'
                }`}
              >
                <Compass className="h-3 w-3" /> Radius Circle
              </button>
            </div>
          </div>

          {editMode === 'POLYGON' ? (
            <div className="space-y-2 text-[11px] text-white/60">
              <p className="leading-relaxed">
                Click points on the map to trace the polygon around <strong>{selectedArea?.name}</strong> (minimum 3 points). Drag any numbered vertex to refine boundaries.
              </p>
              <div className="flex gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setDraftPolygon((prev) => prev.slice(0, -1))}
                  disabled={draftPolygon.length === 0}
                  className="text-[10px] flex-1"
                >
                  <RotateCcw className="h-3 w-3 mr-1" /> Undo Vertex
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setDraftPolygon([])}
                  disabled={draftPolygon.length === 0}
                  className="text-[10px] text-rose-400 hover:bg-rose-500/10"
                >
                  <Trash2 className="h-3 w-3 mr-1" /> Clear
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 text-[11px] text-white/60">
              <p className="leading-relaxed">
                Click the map to place the center for <strong>{selectedArea?.name}</strong>, then set delivery radius (meters).
              </p>
              <div>
                <label className="text-[10px] font-bold text-white/50 block mb-1">
                  Radius: {(draftRadiusMeters / 1000).toFixed(1)} km ({draftRadiusMeters}m)
                </label>
                <input
                  type="range"
                  min={500}
                  max={15000}
                  step={250}
                  value={draftRadiusMeters}
                  onChange={(e) => setDraftRadiusMeters(Number(e.target.value))}
                  className="w-full accent-purple-500"
                />
              </div>
              {draftCenter && (
                <p className="text-[10px] font-mono text-white/50">
                  Center: {draftCenter.lat}, {draftCenter.lng}
                </p>
              )}
            </div>
          )}

          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block mb-1">
              Audit Note (optional)
            </label>
            <Input
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder="e.g. Updated Vijayanagar perimeter boundary"
              className="text-xs"
            />
          </div>

          <Button
            type="button"
            size="sm"
            className="w-full"
            isLoading={isSavingBoundary}
            disabled={isCreatingNew ? !newZoneName.trim() : !selectedArea}
            onClick={handleSave}
          >
            <Save className="h-3.5 w-3.5 mr-1.5" />{' '}
            {isCreatingNew ? 'Create & Save Boundary' : 'Save Coverage Boundary'}
          </Button>
        </div>
      </div>

      {overlappingBoundaries.length > 0 && (
        <div className="p-3 rounded-xl border border-purple-500/20 bg-purple-500/5 text-[11px] space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-purple-300">
            <Compass className="h-3.5 w-3.5" />
            <span>Overlapping Geographic Boundaries Detected ({overlappingBoundaries.length})</span>
          </div>
          <p className="text-white/60 text-[10px]">
            Overlapping polygons resolve deterministically by Priority → Polygon Specificity → Enabled Status:
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {overlappingBoundaries.map((ob, idx) => (
              <span key={idx} className="px-2 py-0.5 rounded bg-black/30 border border-white/10 text-[10px] text-white/80">
                {ob.areaA} ∩ {ob.areaB}
              </span>
            ))}
          </div>
        </div>
      )}

      {overlappingPostalCodes.length > 0 && (
        <div className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5 text-[11px] space-y-1">
          <div className="flex items-center gap-1.5 font-bold text-amber-300">
            <MapPin className="h-3.5 w-3.5" />
            <span>Shared PIN Codes Detected Across Multiple Localities</span>
          </div>
          <p className="text-white/60 text-[10px]">
            Define polygon boundaries above so GPS coordinates match the exact locality even when postal PIN codes overlap:
          </p>
          <div className="flex flex-wrap gap-1.5 pt-1">
            {overlappingPostalCodes.map((o) => (
              <span key={o.postalCode} className="px-2 py-0.5 rounded bg-black/30 border border-white/10 text-[10px] text-white/80">
                <strong className="font-mono">{o.postalCode}</strong>: {o.areas.join(', ')}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
