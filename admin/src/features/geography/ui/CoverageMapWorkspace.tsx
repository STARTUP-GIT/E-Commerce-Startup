'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { stateApi } from '../../states/api/stateApi';
import { cityApi } from '../../cities/api/cityApi';
import { geographyApi } from '../api/geographyApi';
import {
  ATLAS_DARK_MAP_STYLES,
  loadGoogleMapsBrowserApi,
} from '@/lib/googleMaps';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { useUIStore } from '@/lib/store/uiStore';
import { useConfirmStore } from '@/lib/store/confirmStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import {
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  Eye,
  Loader2,
  Map as MapIcon,
  Maximize2,
  PenTool,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
  Upload,
  UploadCloud,
} from 'lucide-react';

interface LatLng {
  lat: number;
  lng: number;
}

function geoJsonToVertices(geo: any): LatLng[] {
  if (!geo) return [];
  if (geo.type === 'Polygon' && Array.isArray(geo.coordinates?.[0])) {
    const ring = geo.coordinates[0];
    const pts = ring
      .map((c: number[]) => ({ lat: Number(c[1]), lng: Number(c[0]) }))
      .filter((p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (
      pts.length > 3 &&
      Math.abs(pts[0].lat - pts[pts.length - 1].lat) < 1e-9 &&
      Math.abs(pts[0].lng - pts[pts.length - 1].lng) < 1e-9
    ) {
      return pts.slice(0, -1);
    }
    return pts;
  }
  if (geo.type === 'MultiPolygon' && Array.isArray(geo.coordinates?.[0]?.[0])) {
    const ring = geo.coordinates[0][0];
    const pts = ring.map((c: number[]) => ({ lat: Number(c[1]), lng: Number(c[0]) }));
    return pts.length > 3 ? pts.slice(0, -1) : pts;
  }
  return [];
}

function verticesToGeoJson(vertices: LatLng[]) {
  if (vertices.length < 3) return null;
  const ring = vertices.map((v) => [v.lng, v.lat]);
  ring.push([vertices[0].lng, vertices[0].lat]);
  return { type: 'Polygon', coordinates: [ring] };
}

function polygonStatusBadge(g: any): { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' } {
  if (g.isDraft) return { label: 'DRAFT', variant: 'warning' };
  if (g.isActive === false) return { label: 'PUBLISHED (DISABLED)', variant: 'secondary' };
  return { label: 'PUBLISHED & ENABLED', variant: 'success' };
}

export function CoverageMapWorkspace({
  initialDistrictId = '',
  initialAreaId = '',
  initialTownId = '',
  initialLocalityId = '',
}: {
  initialDistrictId?: string;
  initialAreaId?: string;
  initialTownId?: string;
  initialLocalityId?: string;
}) {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { showConfirm } = useConfirmStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, canPublishInScope, isReadOnly } = useRegionPermissions();
  const canEdit =
    canWriteInScope &&
    !isReadOnly &&
    canAny('locations.polygons.manage', 'locations.areas.manage', 'locations.districts.manage', 'catalog.manage');

  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);
  const refOverlaysRef = useRef<any[]>([]);
  const draftMarkersRef = useRef<any[]>([]);
  const draftPolyRef = useRef<any>(null);
  const lastFittedKeyRef = useRef<string>('');
  const clientGeocodeCacheRef = useRef<Map<string, { center: LatLng; bounds: any | null }>>(new Map());

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [mapMode, setMapMode] = useState<'simple' | 'advanced'>('simple');
  const [resolvedFallbackContext, setResolvedFallbackContext] = useState<{
    key: string;
    center: LatLng | null;
    bounds: { north: number; south: number; east: number; west: number } | null;
    status: 'OK' | 'UNAVAILABLE';
  } | null>(null);

  const initialUrlParams = useMemo(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search);
  }, []);

  // 6-Step Guided Hierarchy Selector: State -> District -> Subdivision -> Town -> Locality -> Service Area
  const [selectedState, setSelectedState] = useState(() => initialUrlParams?.get('state') || '');
  const [selectedDistrictId, setSelectedDistrictId] = useState(
    () => initialDistrictId || initialUrlParams?.get('districtId') || ''
  );
  const [selectedSubdivisionId, setSelectedSubdivisionId] = useState(
    () => initialUrlParams?.get('subdivisionId') || ''
  );
  const [selectedTownId, setSelectedTownId] = useState(
    () => initialTownId || initialUrlParams?.get('townId') || ''
  );
  const [selectedLocalityId, setSelectedLocalityId] = useState(
    () => initialLocalityId || initialUrlParams?.get('localityId') || ''
  );
  const [selectedAreaId, setSelectedAreaId] = useState(
    () => initialAreaId || initialUrlParams?.get('areaId') || ''
  );

  const [showCreateArea, setShowCreateArea] = useState(false);
  const [newAreaName, setNewAreaName] = useState('');
  const [newAreaPins, setNewAreaPins] = useState('');

  const [editingGeomId, setEditingGeomId] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftVertices, setDraftVertices] = useState<LatLng[]>([]);
  const [polyName, setPolyName] = useState('');
  const [priority, setPriority] = useState('0');
  const [geoJsonText, setGeoJsonText] = useState('');
  const [publishSummary, setPublishSummary] = useState('');
  const [impactPreviewText, setImpactPreviewText] = useState<string | null>(null);
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    errors: string[];
    warnings: string[];
    overlaps?: any[];
    normalized?: any;
  } | null>(null);

  const { data: statesData } = useQuery({ queryKey: ['states'], queryFn: stateApi.getStates });
  const { data: citiesData } = useQuery({ queryKey: ['cities'], queryFn: cityApi.getCities });
  const { data: hierarchyData } = useQuery({ queryKey: ['region-hierarchy-tree'], queryFn: cityApi.getHierarchyTree });

  const allStates: any[] = statesData?.states ?? statesData?.data ?? statesData ?? [];
  const allDistricts: any[] = citiesData?.cities ?? [];

  const configuredStateNames = useMemo(
    () => Array.from(new Set(allDistricts.map((d) => d.state).filter(Boolean))),
    [allDistricts]
  );

  const activeDistrictObj = useMemo(() => {
    if (selectedDistrictId) return allDistricts.find((d) => d.id === selectedDistrictId) || null;
    if (selectedState) return allDistricts.find((d) => String(d.state).toLowerCase() === selectedState.toLowerCase()) || null;
    return allDistricts[0] || null;
  }, [allDistricts, selectedDistrictId, selectedState]);

  const activeState = selectedState || activeDistrictObj?.state || configuredStateNames[0] || '';
  const filteredDistricts = useMemo(
    () => allDistricts.filter((d) => !activeState || String(d.state).toLowerCase() === activeState.toLowerCase()),
    [allDistricts, activeState]
  );
  const activeDistrictId =
    selectedDistrictId && filteredDistricts.some((d) => d.id === selectedDistrictId)
      ? selectedDistrictId
      : filteredDistricts[0]?.id || '';

  const { data: detailsData } = useQuery({
    queryKey: ['district-details', activeDistrictId],
    queryFn: () => cityApi.getDistrictDetails(activeDistrictId),
    enabled: Boolean(activeDistrictId),
  });

  const districtObj = detailsData?.district || null;
  const subdivisions: any[] = districtObj?.subdivisions ?? [];
  const allTowns: any[] = districtObj?.cityTowns ?? [];
  const towns = useMemo(
    () => allTowns.filter((t: any) => !selectedSubdivisionId || t.subdivisionId === selectedSubdivisionId),
    [allTowns, selectedSubdivisionId]
  );
  const localities: any[] = districtObj?.localities ?? [];
  const serviceAreas: any[] = districtObj?.serviceAreas ?? [];

  const filteredLocalities = useMemo(
    () =>
      localities.filter((l: any) => {
        if (selectedTownId) return l.cityTownId === selectedTownId;
        if (selectedSubdivisionId) return l.subdivisionId === selectedSubdivisionId;
        return true;
      }),
    [localities, selectedTownId, selectedSubdivisionId]
  );

  const filteredAreas = useMemo(
    () =>
      serviceAreas.filter((a: any) => {
        if (selectedLocalityId) return a.localityId === selectedLocalityId;
        if (selectedTownId) return a.cityTownId === selectedTownId;
        if (selectedSubdivisionId) {
          const townIdsInSub = new Set(towns.map((t: any) => t.id));
          return a.cityTownId && townIdsInSub.has(a.cityTownId);
        }
        return true;
      }),
    [serviceAreas, selectedTownId, selectedLocalityId, selectedSubdivisionId, towns]
  );

  // Strict cascading selection: never retain or fall back to an area outside the active filtered hierarchy
  const activeAreaId =
    selectedAreaId && filteredAreas.some((a: any) => a.id === selectedAreaId)
      ? selectedAreaId
      : filteredAreas[0]?.id || '';
  const activeArea = filteredAreas.find((a: any) => a.id === activeAreaId) || null;
  const activeGeometries: any[] = activeArea?.geometries || [];
  const draftCount = hierarchyData?.draftChangesCount ?? 0;

  const hasUnsavedDraft = isDrawing || draftVertices.length > 0 || Boolean(editingGeomId);

  const guardContextSwitch = (applySwitch: () => void) => {
    if (!hasUnsavedDraft) {
      applySwitch();
      return;
    }
    showConfirm({
      title: 'Unsaved Polygon Draft',
      message:
        'You have an active or unsaved polygon drawing in the current location. Discard it and switch to the new location?',
      confirmText: 'Discard & Switch',
      onConfirm: () => {
        setIsDrawing(false);
        setDraftVertices([]);
        setEditingGeomId(null);
        setGeoJsonText('');
        setValidationResult(null);
        setImpactPreviewText(null);
        applySwitch();
      },
    });
  };

  // Persist selected context in URL query parameters so browser refresh restores it
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const setOrDel = (k: string, v: string) => {
      if (v) url.searchParams.set(k, v);
      else url.searchParams.delete(k);
    };
    setOrDel('state', activeState);
    setOrDel('districtId', activeDistrictId);
    setOrDel('subdivisionId', selectedSubdivisionId);
    setOrDel('townId', selectedTownId);
    setOrDel('localityId', selectedLocalityId);
    setOrDel('areaId', activeAreaId);
    window.history.replaceState({}, '', url.toString());
  }, [activeState, activeDistrictId, selectedSubdivisionId, selectedTownId, selectedLocalityId, activeAreaId]);

  const mapContextKey = `${activeState}|${activeDistrictId}|${selectedSubdivisionId}|${selectedTownId}|${selectedLocalityId}|${activeAreaId}`;

  const { data: mapContext, isFetching: mapContextLoading, error: mapContextError } = useQuery({
    queryKey: [
      'geography-map-context',
      activeState,
      activeDistrictId,
      selectedSubdivisionId,
      selectedTownId,
      selectedLocalityId,
      activeAreaId,
    ],
    queryFn: ({ signal }) =>
      geographyApi.getMapContext(
        {
          state: activeState || undefined,
          districtId: activeDistrictId || undefined,
          subdivisionId: selectedSubdivisionId || undefined,
          townId: selectedTownId || undefined,
          localityId: selectedLocalityId || undefined,
          serviceAreaId: activeAreaId || undefined,
        },
        signal
      ),
    enabled: Boolean(activeState || activeDistrictId),
    staleTime: 60_000,
  });

  useEffect(() => {
    if (initialDistrictId) {
      setSelectedDistrictId(initialDistrictId);
      const d = allDistricts.find((x) => x.id === initialDistrictId);
      if (d?.state) setSelectedState(d.state);
    }
  }, [initialDistrictId, allDistricts]);

  useEffect(() => {
    if (initialTownId) setSelectedTownId(initialTownId);
  }, [initialTownId]);

  useEffect(() => {
    if (initialLocalityId) setSelectedLocalityId(initialLocalityId);
  }, [initialLocalityId]);

  useEffect(() => {
    if (initialAreaId) setSelectedAreaId(initialAreaId);
  }, [initialAreaId]);

  // Load Google Maps
  useEffect(() => {
    let mounted = true;
    loadGoogleMapsBrowserApi()
      .then((g) => {
        if (!mounted || !mapContainerRef.current) return;
        const map = new g.maps.Map(mapContainerRef.current, {
          center: { lat: 12.2958, lng: 76.6394 },
          zoom: 12,
          styles: ATLAS_DARK_MAP_STYLES,
          mapTypeControl: true,
          streetViewControl: false,
          fullscreenControl: true,
        });
        mapRef.current = map;
        setMapReady(true);
        setMapError(null);
      })
      .catch((err: any) => {
        if (!mounted) return;
        setMapError(err?.message || 'Google Maps JavaScript API unavailable.');
        setMapReady(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  // Map click listener for drawing vertices
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google?.maps) return;
    const map = mapRef.current;
    const listener = map.addListener('click', (evt: any) => {
      if (!isDrawing || !evt?.latLng) return;
      const pt = { lat: Number(evt.latLng.lat().toFixed(7)), lng: Number(evt.latLng.lng().toFixed(7)) };
      setDraftVertices((prev) => {
        const next = [...prev, pt];
        const gj = verticesToGeoJson(next);
        if (gj) setGeoJsonText(JSON.stringify(gj, null, 2));
        return next;
      });
      setValidationResult(null);
      setImpactPreviewText(null);
    });
    return () => {
      if (listener && typeof listener.remove === 'function') listener.remove();
    };
  }, [mapReady, isDrawing]);

  // Render existing polygons + draft vertices on map
  useEffect(() => {
    if (!mapReady || !mapRef.current || !window.google?.maps) return;
    const gMaps = window.google.maps as any;
    const map = mapRef.current;

    overlaysRef.current.forEach((o) => o.setMap(null));
    overlaysRef.current = [];
    refOverlaysRef.current.forEach((o) => o.setMap(null));
    refOverlaysRef.current = [];
    draftMarkersRef.current.forEach((m) => m.setMap(null));
    draftMarkersRef.current = [];
    if (draftPolyRef.current) {
      draftPolyRef.current.setMap(null);
      draftPolyRef.current = null;
    }

    // Render Administrative / Context Reference Boundary (never treated as published delivery coverage)
    const refBounds = mapContext?.administrativeBoundary?.bounds || resolvedFallbackContext?.bounds;
    if (refBounds && gMaps.Rectangle) {
      const refRect = new gMaps.Rectangle({
        bounds: refBounds,
        strokeColor: '#64748b',
        strokeOpacity: 0.75,
        strokeWeight: 1.5,
        fillColor: '#64748b',
        fillOpacity: 0.06,
        clickable: false,
        map,
      });
      refOverlaysRef.current.push(refRect);
    }

    const bounds = new gMaps.LatLngBounds();
    let hasBounds = false;

    for (const area of serviceAreas) {
      const geoms: any[] =
        Array.isArray(area.geometries) && area.geometries.length > 0
          ? area.geometries
          : area.polygonGeoJson
          ? [{ id: `legacy_${area.id}`, geoJson: area.polygonGeoJson, isActive: area.isActive, isDraft: false }]
          : [];

      for (const geom of geoms) {
        const verts = geoJsonToVertices(geom.geoJson);
        if (verts.length < 3) continue;
        const isSelected = area.id === activeAreaId;
        const color = geom.isDraft
          ? '#06b6d4'
          : isSelected
          ? '#a855f7'
          : area.effectiveIsActive
          ? '#10b981'
          : '#f59e0b';

        if (gMaps.Polygon) {
          const poly = new gMaps.Polygon({
            paths: verts,
            strokeColor: color,
            strokeOpacity: 0.95,
            strokeWeight: isSelected ? 3 : 2,
            fillColor: color,
            fillOpacity: isSelected ? 0.25 : 0.14,
            clickable: !isDrawing,
            map,
          });
          poly.addListener('click', () => {
            if (!isDrawing) {
              setSelectedAreaId(area.id);
              if (area.cityTownId) setSelectedTownId(area.cityTownId);
              if (area.localityId) setSelectedLocalityId(area.localityId);
            }
          });
          overlaysRef.current.push(poly);
        }
        verts.forEach((v) => {
          bounds.extend(v);
          hasBounds = true;
        });
      }
    }

    if (draftVertices.length >= 2 && gMaps.Polygon) {
      draftPolyRef.current = new gMaps.Polygon({
        paths: draftVertices,
        strokeColor: '#a855f7',
        strokeOpacity: 1,
        strokeWeight: 2.5,
        fillColor: '#a855f7',
        fillOpacity: 0.22,
        map,
      });
    }

    draftVertices.forEach((v, idx) => {
      const marker = new gMaps.Marker({
        position: v,
        map,
        draggable: canEdit,
        label: { text: String(idx + 1), color: '#ffffff', fontSize: '10px' },
      });
      marker.addListener('dragend', () => {
        const pos = marker.getPosition();
        if (!pos) return;
        setDraftVertices((prev) => {
          const next = [...prev];
          next[idx] = { lat: Number(pos.lat().toFixed(7)), lng: Number(pos.lng().toFixed(7)) };
          const gj = verticesToGeoJson(next);
          if (gj) setGeoJsonText(JSON.stringify(gj, null, 2));
          return next;
        });
        setValidationResult(null);
        setImpactPreviewText(null);
      });
      draftMarkersRef.current.push(marker);
    });

    if (hasBounds && draftVertices.length === 0 && !mapContext?.bounds && !mapContext?.center) {
      map.fitBounds(bounds, 48);
    }
  }, [mapReady, serviceAreas, activeAreaId, draftVertices, isDrawing, canEdit, mapContext, resolvedFallbackContext]);

  const applyMapPosition = (
    targetBounds: { north: number; south: number; east: number; west: number } | null,
    targetCenter: LatLng | null,
    zoom: number
  ) => {
    if (!mapReady || !mapRef.current || !window.google?.maps) return;
    const map = mapRef.current;
    if (targetBounds) {
      map.fitBounds(targetBounds, { top: 48, right: 48, bottom: 48, left: 48 });
    } else if (targetCenter) {
      map.panTo(targetCenter);
      map.setZoom(zoom);
    }
  };

  // Automatic smart positioning when selected hierarchy context changes (never interrupts active drawing)
  useEffect(() => {
    if (!mapReady || !mapRef.current || !mapContext || isDrawing || draftVertices.length > 0) return;
    if (lastFittedKeyRef.current === mapContextKey) return;

    const zoom = Number(mapContext.recommendedZoom || 12);
    if (mapContext.bounds || mapContext.center) {
      lastFittedKeyRef.current = mapContextKey;
      setResolvedFallbackContext(null);
      applyMapPosition(mapContext.bounds || null, mapContext.center || null, zoom);
      return;
    }

    // Authoritative browser Geocoder fallback when backend has no stored coordinates (cached, no fabricated coords)
    const te = mapContext.targetEntity || {};
    const queryParts = [te.localityName, te.townName, te.subdivisionName, te.districtName, te.stateName, 'India'].filter(Boolean);
    const query = queryParts.join(', ');
    if (!query) {
      lastFittedKeyRef.current = mapContextKey;
      setResolvedFallbackContext({ key: mapContextKey, center: null, bounds: null, status: 'UNAVAILABLE' });
      return;
    }

    const cached = clientGeocodeCacheRef.current.get(query.toLowerCase());
    if (cached) {
      lastFittedKeyRef.current = mapContextKey;
      setResolvedFallbackContext({ key: mapContextKey, center: cached.center, bounds: cached.bounds, status: 'OK' });
      applyMapPosition(cached.bounds, cached.center, zoom);
      return;
    }

    const gMaps = window.google?.maps as any;
    if (!gMaps?.Geocoder) {
      lastFittedKeyRef.current = mapContextKey;
      setResolvedFallbackContext({ key: mapContextKey, center: null, bounds: null, status: 'UNAVAILABLE' });
      return;
    }

    let cancelled = false;
    const geocoder = new gMaps.Geocoder();
    geocoder.geocode({ address: query, region: 'IN' }, (results: any[], status: string) => {
      if (cancelled) return;
      const first = status === 'OK' && Array.isArray(results) ? results[0] : null;
      const loc = first?.geometry?.location;
      if (!loc) {
        lastFittedKeyRef.current = mapContextKey;
        setResolvedFallbackContext({ key: mapContextKey, center: null, bounds: null, status: 'UNAVAILABLE' });
        return;
      }
      const center = { lat: Number(loc.lat()), lng: Number(loc.lng()) };
      const vp = first.geometry?.viewport || first.geometry?.bounds;
      const ne = vp?.getNorthEast?.();
      const sw = vp?.getSouthWest?.();
      const bounds =
        ne && sw
          ? { north: Number(ne.lat()), south: Number(sw.lat()), east: Number(ne.lng()), west: Number(sw.lng()) }
          : null;
      clientGeocodeCacheRef.current.set(query.toLowerCase(), { center, bounds });
      lastFittedKeyRef.current = mapContextKey;
      setResolvedFallbackContext({ key: mapContextKey, center, bounds, status: 'OK' });
      applyMapPosition(bounds, center, zoom);
    });

    return () => {
      cancelled = true;
    };
  }, [mapReady, mapContextKey, mapContext, isDrawing, draftVertices.length]);

  const createServiceAreaMutation = useMutation({
    mutationFn: () => {
      if (!activeDistrictId || !newAreaName.trim()) {
        throw new Error('Select a district and enter a service area name.');
      }
      return cityApi.createServiceArea(activeDistrictId, {
        name: newAreaName.trim(),
        cityTownId: selectedTownId || null,
        localityId: selectedLocalityId || null,
        postalCodes: newAreaPins,
        isActive: false,
      });
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      const createdId = res?.serviceArea?.id;
      if (createdId) setSelectedAreaId(createdId);
      setNewAreaName('');
      setNewAreaPins('');
      setShowCreateArea(false);
      showToast('Service area created. Now draw or import its polygon.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const validateMutation = useMutation({
    mutationFn: async () => {
      const payloadGeo = geoJsonText.trim() ? JSON.parse(geoJsonText) : verticesToGeoJson(draftVertices);
      if (!payloadGeo) throw new Error('Draw at least 3 polygon points or paste valid GeoJSON.');
      return geographyApi.validatePolygon({
        districtId: activeDistrictId,
        serviceAreaId: activeAreaId,
        excludeGeomId: editingGeomId || undefined,
        geoJson: payloadGeo,
      });
    },
    onSuccess: (res) => {
      setValidationResult(res);
      if (res.valid) {
        showToast('Polygon geometry validated cleanly.', 'success');
      } else {
        showToast(res.errors?.[0] || 'Polygon validation failed.', 'error');
      }
    },
    onError: (e: any) => showToast(e?.message || 'Invalid GeoJSON payload', 'error'),
  });

  const handlePreviewImpact = async () => {
    try {
      const res = await validateMutation.mutateAsync();
      if (!res.valid) {
        setImpactPreviewText(`Cannot publish: ${res.errors?.[0] || 'Polygon is invalid.'}`);
        return;
      }
      const areaKm2 = res.normalized?.areaSqMeters
        ? `${(res.normalized.areaSqMeters / 1_000_000).toFixed(2)} km²`
        : 'valid area';
      const overlapNote =
        (res.overlaps || []).length > 0
          ? ` Overlaps with ${(res.overlaps || []).map((o: any) => `${o.areaName} (priority ${o.priority})`).join(', ')}.`
          : ' Zero overlaps with other published polygons.';
      const parentLineage = `${activeState} → ${districtObj?.displayName || districtObj?.name || 'District'} → ${
        activeArea?.parentTownName || 'No Town'
      } → ${activeArea?.parentLocalityName || 'No Locality'} → ${activeArea?.name || 'Service Area'}`;
      const parentReady = Boolean(
        districtObj?.isActive &&
          !districtObj?.maintenanceMode &&
          districtObj?.launchStatus === 'LAUNCHED' &&
          activeArea?.parentTownIsActive !== false &&
          activeArea?.parentLocalityIsActive !== false &&
          activeArea?.isActive
      );
      setImpactPreviewText(
        `Target: ${parentLineage} (${areaKm2}).${overlapNote} ${
          parentReady
            ? 'Publishing this polygon will immediately mark coordinates inside it as AVAILABLE for customers.'
            : `Note: Coordinates inside will remain DISABLED (${activeArea?.effectiveReason || 'parent/area disabled'}) until enabled.`
        }`
      );
    } catch {
      // handled by validateMutation.onError
    }
  };

  const savePolygonMutation = useMutation({
    mutationFn: async (asDraft: boolean) => {
      if (!activeDistrictId || !activeAreaId) throw new Error('Select a district and service area first.');
      const payloadGeo = geoJsonText.trim() ? JSON.parse(geoJsonText) : verticesToGeoJson(draftVertices);
      if (!payloadGeo) throw new Error('At least 3 polygon vertices are required.');

      const val = await geographyApi.validatePolygon({
        districtId: activeDistrictId,
        serviceAreaId: activeAreaId,
        excludeGeomId: editingGeomId || undefined,
        geoJson: payloadGeo,
      });
      setValidationResult(val);
      if (!val.valid) {
        throw new Error(val.errors?.[0] || 'Polygon geometry is invalid and cannot be saved.');
      }

      if (editingGeomId) {
        return cityApi.updateAreaGeometry(activeDistrictId, activeAreaId, editingGeomId, {
          name: polyName.trim() || undefined,
          geoJson: payloadGeo,
          priority: Number(priority) || 0,
          isDraft: asDraft,
        });
      }
      return cityApi.createAreaGeometry(activeDistrictId, activeAreaId, {
        name: polyName.trim() || activeArea?.name,
        geoJson: payloadGeo,
        priority: Number(priority) || 0,
        isActive: true,
        isDraft: asDraft,
      });
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setIsDrawing(false);
      setEditingGeomId(null);
      setDraftVertices([]);
      setGeoJsonText('');
      setPolyName('');
      setImpactPreviewText(null);
      showToast(res?.message || 'Polygon saved.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const deleteGeometryMutation = useMutation({
    mutationFn: (geomId: string) => cityApi.deleteAreaGeometry(activeDistrictId, activeAreaId, geomId),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('Polygon deleted and service area synchronized.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const publishMutation = useMutation({
    mutationFn: () => cityApi.publishConfiguration(publishSummary.trim() || undefined),
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setPublishSummary('');
      showToast(res?.message || 'Draft polygons published live.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const geom =
        parsed.type === 'FeatureCollection'
          ? parsed.features?.[0]?.geometry
          : parsed.type === 'Feature'
          ? parsed.geometry
          : parsed;
      if (!geom) throw new Error('No Polygon or MultiPolygon found in GeoJSON file.');
      setGeoJsonText(JSON.stringify(geom, null, 2));
      setDraftVertices(geoJsonToVertices(geom));
      setValidationResult(null);
      setImpactPreviewText(null);
      showToast('GeoJSON loaded into editor. Click Validate before saving.', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Invalid GeoJSON file.', 'error');
    }
  };

  const handleUndoVertex = () => {
    setDraftVertices((prev) => {
      const next = prev.slice(0, -1);
      const gj = verticesToGeoJson(next);
      setGeoJsonText(gj ? JSON.stringify(gj, null, 2) : '');
      return next;
    });
    setValidationResult(null);
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Guided 5-Step Hierarchy Selection */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <MapIcon className="h-4 w-4 text-purple-400" />
                <h2 className="text-sm font-bold text-white">Guided Coverage Map Workflow</h2>
                {draftCount > 0 && (
                  <Badge variant="warning" className="text-[10px]">
                    {draftCount} Draft Polygon(s) Pending Publish
                  </Badge>
                )}
                <div className="inline-flex rounded-lg border border-white/10 bg-black/40 p-0.5 ml-auto sm:ml-2">
                  <button
                    type="button"
                    onClick={() => setMapMode('simple')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      mapMode === 'simple' ? 'bg-purple-500/30 text-purple-100' : 'text-white/55 hover:text-white'
                    }`}
                  >
                    Simple Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => setMapMode('advanced')}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                      mapMode === 'advanced' ? 'bg-purple-500/30 text-purple-100' : 'text-white/55 hover:text-white'
                    }`}
                  >
                    Advanced Mode
                  </button>
                </div>
              </div>
              <p className="text-xs text-white/50">
                {mapMode === 'simple'
                  ? 'Select locality & service area, draw its boundary on the map, validate, and publish.'
                  : 'Advanced mode: edit raw GeoJSON, polygon priorities, multiple geometries & overlap diagnostics.'}
              </p>
            </div>
            {canPublishInScope && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Input
                  value={publishSummary}
                  onChange={(e) => setPublishSummary(e.target.value)}
                  placeholder="Publish note..."
                  className="w-44 text-xs h-9"
                />
                <Button
                  size="sm"
                  onClick={() => publishMutation.mutate()}
                  isLoading={publishMutation.isPending}
                >
                  <UploadCloud className="h-3.5 w-3.5 mr-1.5" /> Publish Drafts
                </Button>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-bold uppercase text-white/45 block">1. State / UT</label>
              <select
                value={activeState}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedState(val);
                    setSelectedDistrictId('');
                    setSelectedSubdivisionId('');
                    setSelectedTownId('');
                    setSelectedLocalityId('');
                    setSelectedAreaId('');
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {(configuredStateNames.length > 0 ? configuredStateNames : allStates.map((s) => s.name)).map((stName) => (
                  <option key={stName} value={stName}>{stName}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-bold uppercase text-white/45 block">2. District</label>
              <select
                value={activeDistrictId}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedDistrictId(val);
                    setSelectedSubdivisionId('');
                    setSelectedTownId('');
                    setSelectedLocalityId('');
                    setSelectedAreaId('');
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {filteredDistricts.length === 0 ? (
                  <option value="">No districts in {activeState}</option>
                ) : (
                  filteredDistricts.map((d) => (
                    <option key={d.id} value={d.id}>{d.displayName || d.name}</option>
                  ))
                )}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-bold uppercase text-white/45 block">3. Subdivision / Taluk</label>
              <select
                value={selectedSubdivisionId}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedSubdivisionId(val);
                    setSelectedTownId('');
                    setSelectedLocalityId('');
                    setSelectedAreaId('');
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">All Subdivisions ({subdivisions.length})</option>
                {subdivisions.map((s: any) => (
                  <option key={s.id} value={s.id}>{s.displayName || s.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-bold uppercase text-white/45 block">4. Town / City / Village</label>
              <select
                value={selectedTownId}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedTownId(val);
                    setSelectedLocalityId('');
                    setSelectedAreaId('');
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">All Towns ({towns.length})</option>
                {towns.map((t: any) => (
                  <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <label className="text-[10px] font-bold uppercase text-white/45 block">5. Locality</label>
              <select
                value={selectedLocalityId}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedLocalityId(val);
                    setSelectedAreaId('');
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">All Localities ({filteredLocalities.length})</option>
                {filteredLocalities.map((l: any) => (
                  <option key={l.id} value={l.id}>{l.displayName || l.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1 min-w-0">
              <div className="flex items-center justify-between">
                <label className="text-[10px] font-bold uppercase text-white/45 block">6. Service Area</label>
                {canEdit && activeDistrictId && (
                  <button
                    type="button"
                    onClick={() => setShowCreateArea((v) => !v)}
                    className="text-[10px] text-purple-300 hover:underline cursor-pointer"
                  >
                    + New Area
                  </button>
                )}
              </div>
              <select
                value={activeAreaId}
                onChange={(e) => {
                  const val = e.target.value;
                  guardContextSwitch(() => {
                    setSelectedAreaId(val);
                    setImpactPreviewText(null);
                    lastFittedKeyRef.current = '';
                  });
                }}
                className="w-full min-w-0 h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {filteredAreas.length === 0 ? (
                  <option value="">No service areas match filter</option>
                ) : (
                  filteredAreas.map((a: any) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({(a.geometries || []).length} poly)
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {/* Inline Create Service Area for Exact Selected Locality */}
          {showCreateArea && canEdit && (
            <div className="p-3 rounded-xl border border-purple-500/30 bg-purple-500/5 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end text-xs">
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-white/50 block">New Service Area Name</label>
                <Input value={newAreaName} onChange={(e) => setNewAreaName(e.target.value)} placeholder="e.g. Vijayanagar Stage 2" />
              </div>
              <div className="space-y-1">
                <label className="text-[10px] uppercase font-bold text-white/50 block">PIN Codes (optional)</label>
                <Input value={newAreaPins} onChange={(e) => setNewAreaPins(e.target.value)} placeholder="570017" />
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="ghost" onClick={() => setShowCreateArea(false)}>Cancel</Button>
                <Button
                  size="sm"
                  isLoading={createServiceAreaMutation.isPending}
                  disabled={!newAreaName.trim()}
                  onClick={() => createServiceAreaMutation.mutate()}
                >
                  Create Under Selected Locality
                </Button>
              </div>
            </div>
          )}

          {/* Active Service Area Lineage Lock & Controls */}
          <div className="p-3 rounded-xl bg-black/30 border border-white/10 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-xs">
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-white/50">Target Polygon Owner:</span>
                <span className="font-bold text-white break-words">
                  {activeArea
                    ? `${activeState} → ${districtObj?.displayName || districtObj?.name || 'District'} → ${
                        activeArea.parentTownName || 'District-wide'
                      } → ${activeArea.parentLocalityName || 'Unlinked Locality'} → ${activeArea.name}`
                    : 'No Service Area selected'}
                </span>
              </div>
              {activeArea && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={activeArea.isActive ? 'success' : 'secondary'} className="text-[9px]">
                    Area Config: {activeArea.isActive ? 'ENABLED' : 'DISABLED'}
                  </Badge>
                  <Badge
                    variant={
                      activeArea.polygonStatus === 'PUBLISHED_ENABLED'
                        ? 'success'
                        : activeArea.polygonStatus === 'MISSING'
                        ? 'destructive'
                        : 'warning'
                    }
                    className="text-[9px]"
                  >
                    Polygon: {activeArea.polygonStatus || (activeGeometries.length === 0 ? 'MISSING' : 'CONFIGURED')}
                  </Badge>
                  <span className="text-[11px] text-white/45">
                    {activeArea.effectiveIsActive
                      ? 'Customers inside published polygons see AVAILABLE.'
                      : `Currently ${activeArea.effectiveReason}.`}
                  </span>
                </div>
              )}
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant={isDrawing ? 'destructive' : 'outline'}
                  disabled={!activeAreaId}
                  onClick={() => {
                    setIsDrawing((v) => !v);
                    if (!isDrawing) {
                      setEditingGeomId(null);
                      setDraftVertices([]);
                      setGeoJsonText('');
                      setImpactPreviewText(null);
                    }
                  }}
                >
                  <PenTool className="h-3.5 w-3.5 mr-1.5" />
                  {isDrawing ? 'Stop Drawing' : 'Draw Polygon'}
                </Button>
                {draftVertices.length > 0 && (
                  <Button size="sm" variant="outline" onClick={handleUndoVertex}>
                    <Undo2 className="h-3.5 w-3.5 mr-1" /> Undo Point
                  </Button>
                )}
                {mapMode === 'advanced' && (
                  <label className="h-9 px-3 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] text-xs text-white flex items-center justify-center gap-1.5 cursor-pointer">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Import GeoJSON</span>
                    <input type="file" accept=".json,.geojson" onChange={handleFileUpload} className="hidden" />
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Color Legend & Map Positioning Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-white/70">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-500 border border-slate-300/60" /> Admin Reference Boundary
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Published &amp; Enabled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Published &amp; Disabled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-cyan-500" /> Draft
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-purple-500" /> Selected / Drawing
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {mapContextLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-purple-300">
                  <Loader2 className="h-3 w-3 animate-spin" /> Locating...
                </span>
              )}
              {mapContextError && (
                <span className="text-[11px] text-rose-300">Failed to load location context</span>
              )}
              {!mapContextLoading &&
                resolvedFallbackContext?.key === mapContextKey &&
                resolvedFallbackContext?.status === 'UNAVAILABLE' && (
                  <span className="text-[11px] text-amber-300">
                    Coordinates unavailable for {mapContext?.targetEntity?.name || 'selection'}
                  </span>
                )}
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const bounds = mapContext?.bounds || resolvedFallbackContext?.bounds || null;
                  const center = mapContext?.center || resolvedFallbackContext?.center || null;
                  applyMapPosition(bounds, center, Number(mapContext?.recommendedZoom || 13));
                }}
              >
                <Crosshair className="h-3.5 w-3.5 mr-1" /> Recenter Selected Area
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  const bounds =
                    mapContext?.administrativeBoundary?.bounds ||
                    mapContext?.bounds ||
                    resolvedFallbackContext?.bounds ||
                    null;
                  if (bounds) {
                    applyMapPosition(bounds, null, Number(mapContext?.recommendedZoom || 11));
                  }
                }}
              >
                <Maximize2 className="h-3.5 w-3.5 mr-1" /> Fit Entire Boundary
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Map + Side Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 min-w-0">
        <Card className="xl:col-span-2 border-white/10 bg-white/[0.02] overflow-hidden min-w-0">
          <div className="relative h-[420px] sm:h-[520px] w-full bg-[#090910]">
            <div ref={mapContainerRef} className="h-full w-full" />
            {mapError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0a0a12]/90 space-y-2">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="text-xs font-semibold text-white">{mapError}</p>
                <p className="text-[11px] text-white/50 max-w-md">
                  Configure <code className="text-purple-300">NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code> for interactive map drawing. You can still paste or upload GeoJSON polygons and validate/publish on the right panel.
                </p>
              </div>
            )}
            {isDrawing && mapReady && (
              <div className="absolute top-3 left-3 z-10 px-3 py-1.5 rounded-xl bg-purple-600/90 text-white text-xs font-semibold shadow-lg">
                Drawing for {activeArea?.name || 'Service Area'}: Click map to add points ({draftVertices.length} pts)
              </div>
            )}
          </div>
        </Card>

        {/* Inspector & Polygon Editor */}
        <div className="space-y-4 min-w-0">
          <Card className="border-white/10 bg-white/[0.02]">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                {editingGeomId ? 'Edit Polygon Geometry' : '6–10. Validate, Preview & Publish'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] text-white/45 uppercase block">Coverage Boundary Name</label>
                  <Input value={polyName} onChange={(e) => setPolyName(e.target.value)} placeholder={activeArea?.name || 'Zone Boundary'} />
                </div>
                {mapMode === 'advanced' && (
                  <div className="space-y-1">
                    <label className="text-[10px] text-white/45 uppercase block">Priority</label>
                    <Input type="number" value={priority} onChange={(e) => setPriority(e.target.value)} />
                  </div>
                )}
              </div>

              {mapMode === 'simple' ? (
                <div className="p-2.5 rounded-xl bg-black/30 border border-white/10 text-[11px] text-white/65 space-y-1">
                  <p>
                    <strong className="text-white">Boundary Points Drawn:</strong> {draftVertices.length}
                  </p>
                  <p className="text-white/45">
                    Click &ldquo;Draw Polygon&rdquo; above and click corners around {activeArea?.name || 'the locality'} on the map. Switch to Advanced Mode for GeoJSON import/export.
                  </p>
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-[10px] text-white/45 uppercase block">
                    GeoJSON (lng, lat order • Polygon / MultiPolygon)
                  </label>
                  <textarea
                    rows={5}
                    value={geoJsonText}
                    onChange={(e) => {
                      const val = e.target.value;
                      setGeoJsonText(val);
                      setValidationResult(null);
                      setImpactPreviewText(null);
                      try {
                        const parsed = JSON.parse(val);
                        const verts = geoJsonToVertices(parsed);
                        if (verts.length >= 3) setDraftVertices(verts);
                      } catch {
                        // allow intermediate typing
                      }
                    }}
                    placeholder='{"type":"Polygon","coordinates":[[[76.61,12.29],[76.64,12.29],[76.64,12.31],[76.61,12.31],[76.61,12.29]]]}'
                    className="w-full rounded-xl bg-black/40 border border-white/10 p-2.5 font-mono text-[11px] text-white/90 outline-none focus:border-white/30"
                  />
                </div>
              )}

              {validationResult && (
                <div
                  className={`p-2.5 rounded-xl border text-[11px] space-y-1 ${
                    validationResult.valid
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold">
                    {validationResult.valid ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
                    )}
                    <span>
                      {validationResult.valid
                        ? 'Polygon is valid and ready to save or publish.'
                        : 'Polygon is invalid and cannot be published.'}
                    </span>
                  </div>
                  {(validationResult.errors || []).map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                  {(validationResult.warnings || []).map((w, i) => (
                    <p key={i} className="text-amber-300">⚠ {w}</p>
                  ))}
                  {Array.isArray(validationResult.overlaps) && validationResult.overlaps.length > 0 && (
                    <p className="text-amber-300">⚠ Your polygon overlaps another service area.</p>
                  )}
                </div>
              )}

              {impactPreviewText && (
                <div className="p-2.5 rounded-xl border border-purple-500/30 bg-purple-500/10 text-[11px] text-purple-100">
                  {impactPreviewText}
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => validateMutation.mutate()}
                  isLoading={validateMutation.isPending}
                >
                  Validate
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handlePreviewImpact}
                  disabled={!activeAreaId}
                >
                  <Eye className="h-3.5 w-3.5 mr-1" /> Preview Impact
                </Button>
                {canEdit && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => savePolygonMutation.mutate(true)}
                      isLoading={savePolygonMutation.isPending}
                      disabled={!activeAreaId}
                    >
                      Save Draft
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => savePolygonMutation.mutate(false)}
                      isLoading={savePolygonMutation.isPending}
                      disabled={!activeAreaId}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      {editingGeomId ? 'Publish Update' : 'Save & Publish'}
                    </Button>
                  </>
                )}
                {(draftVertices.length > 0 || editingGeomId) && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setDraftVertices([]);
                      setGeoJsonText('');
                      setEditingGeomId(null);
                      setIsDrawing(false);
                      setValidationResult(null);
                      setImpactPreviewText(null);
                    }}
                  >
                    <RotateCcw className="h-3.5 w-3.5 mr-1" /> Reset
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Existing Polygons in Selected Service Area */}
          <Card className="border-white/10 bg-white/[0.02]">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                {activeArea ? `${activeArea.name} Polygons (${activeGeometries.length})` : 'Area Polygons'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs max-h-64 overflow-y-auto">
              {!activeArea ? (
                <p className="text-white/40">Select a service area above to view its polygons.</p>
              ) : activeGeometries.length === 0 ? (
                <div className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5 text-amber-200 text-[11px]">
                  Status: <strong>MISSING</strong> — {activeArea.name} has no polygon yet. Draw or import a GeoJSON polygon above.
                </div>
              ) : (
                activeGeometries.map((g: any) => {
                  const st = polygonStatusBadge(g);
                  return (
                    <div key={g.id} className="p-2.5 rounded-xl border border-white/10 bg-black/30 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-semibold text-white truncate">{g.name || activeArea.name}</span>
                          <Badge variant={st.variant} className="text-[9px]">{st.label}</Badge>
                        </div>
                        <p className="text-[10px] text-white/45">
                          Belongs to: {activeArea.name} • Priority {g.priority} • {g.areaSqMeters ? `${Math.round(g.areaSqMeters / 10000) / 100} km²` : 'SRID 4326'}
                        </p>
                      </div>
                      {canEdit && (
                        <div className="flex items-center gap-1 shrink-0">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                              setEditingGeomId(g.id);
                              setPolyName(g.name || '');
                              setPriority(String(g.priority ?? 0));
                              setGeoJsonText(JSON.stringify(g.geoJson, null, 2));
                              setDraftVertices(geoJsonToVertices(g.geoJson));
                              setIsDrawing(false);
                              setValidationResult(null);
                              setImpactPreviewText(null);
                            }}
                          >
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              showConfirm({
                                title: `Delete polygon "${g.name || g.id}"?`,
                                message: 'This immediately updates serviceability boundaries.',
                                confirmText: 'Delete Polygon',
                                onConfirm: () => {
                                  deleteGeometryMutation.mutate(g.id);
                                },
                              })
                            }
                          >
                            <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                          </Button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
