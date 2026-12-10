'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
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
  Map as MapIcon,
  PenTool,
  Plus,
  RotateCcw,
  Trash2,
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
    const pts = ring.map((c: number[]) => ({ lat: Number(c[1]), lng: Number(c[0]) })).filter((p: LatLng) => Number.isFinite(p.lat) && Number.isFinite(p.lng));
    if (pts.length > 3 && Math.abs(pts[0].lat - pts[pts.length - 1].lat) < 1e-9 && Math.abs(pts[0].lng - pts[pts.length - 1].lng) < 1e-9) {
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

export function CoverageMapWorkspace({
  initialDistrictId = '',
  initialAreaId = '',
}: {
  initialDistrictId?: string;
  initialAreaId?: string;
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
  const draftMarkersRef = useRef<any[]>([]);
  const draftPolyRef = useRef<any>(null);

  const [mapReady, setMapReady] = useState(false);
  const [mapError, setMapError] = useState<string | null>(null);

  const [selectedDistrictId, setSelectedDistrictId] = useState(initialDistrictId);
  const [selectedAreaId, setSelectedAreaId] = useState(initialAreaId);
  const [editingGeomId, setEditingGeomId] = useState<string | null>(null);
  const [isDrawing, setIsDrawing] = useState(false);
  const [draftVertices, setDraftVertices] = useState<LatLng[]>([]);
  const [polyName, setPolyName] = useState('');
  const [priority, setPriority] = useState('0');
  const [saveAsDraft, setSaveAsDraft] = useState(true);
  const [geoJsonText, setGeoJsonText] = useState('');
  const [publishSummary, setPublishSummary] = useState('');
  const [validationResult, setValidationResult] = useState<{
    valid: boolean;
    errors: string[];
    warnings: string[];
    overlaps?: any[];
  } | null>(null);

  const { data: citiesData } = useQuery({
    queryKey: ['cities'],
    queryFn: cityApi.getCities,
  });
  const districts: any[] = citiesData?.cities ?? [];
  const activeDistrictId = selectedDistrictId || districts[0]?.id || '';

  const { data: detailsData } = useQuery({
    queryKey: ['district-details', activeDistrictId],
    queryFn: () => cityApi.getDistrictDetails(activeDistrictId),
    enabled: Boolean(activeDistrictId),
  });

  const { data: hierarchyData } = useQuery({
    queryKey: ['region-hierarchy-tree'],
    queryFn: cityApi.getHierarchyTree,
  });

  const serviceAreas: any[] = detailsData?.district?.serviceAreas ?? [];
  const activeAreaId =
    selectedAreaId && serviceAreas.some((a) => a.id === selectedAreaId)
      ? selectedAreaId
      : serviceAreas[0]?.id || '';
  const activeArea = serviceAreas.find((a) => a.id === activeAreaId) || null;
  const activeGeometries: any[] = activeArea?.geometries || [];
  const draftCount = hierarchyData?.draftChangesCount ?? 0;

  useEffect(() => {
    if (initialDistrictId) setSelectedDistrictId(initialDistrictId);
  }, [initialDistrictId]);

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
    draftMarkersRef.current.forEach((m) => m.setMap(null));
    draftMarkersRef.current = [];
    if (draftPolyRef.current) {
      draftPolyRef.current.setMap(null);
      draftPolyRef.current = null;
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
            if (!isDrawing) setSelectedAreaId(area.id);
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
      });
      draftMarkersRef.current.push(marker);
    });

    if (hasBounds && draftVertices.length === 0) {
      map.fitBounds(bounds, 40);
    }
  }, [mapReady, serviceAreas, activeAreaId, draftVertices, isDrawing, canEdit]);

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

  const savePolygonMutation = useMutation({
    mutationFn: async () => {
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
          isDraft: saveAsDraft,
        });
      }
      return cityApi.createAreaGeometry(activeDistrictId, activeAreaId, {
        name: polyName.trim() || activeArea?.name,
        geoJson: payloadGeo,
        priority: Number(priority) || 0,
        isActive: true,
        isDraft: saveAsDraft,
      });
    },
    onSuccess: (res: any) => {
      invalidateGeographyQueries(qc);
      setIsDrawing(false);
      setEditingGeomId(null);
      setDraftVertices([]);
      setGeoJsonText('');
      setPolyName('');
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
      showToast(res?.message || 'Configuration published.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      const geom = parsed.type === 'FeatureCollection' ? parsed.features?.[0]?.geometry : parsed.type === 'Feature' ? parsed.geometry : parsed;
      if (!geom) throw new Error('No Polygon or MultiPolygon found in GeoJSON file.');
      setGeoJsonText(JSON.stringify(geom, null, 2));
      setDraftVertices(geoJsonToVertices(geom));
      setValidationResult(null);
      showToast('GeoJSON loaded into editor. Click Validate before saving.', 'info');
    } catch (err: any) {
      showToast(err?.message || 'Invalid GeoJSON file.', 'error');
    }
  };

  return (
    <div className="space-y-4 min-w-0">
      {/* Top Controls */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <MapIcon className="h-4 w-4 text-purple-400" />
                <h2 className="text-sm font-bold text-white">Interactive Coverage Map Workspace</h2>
                {draftCount > 0 && (
                  <Badge variant="warning" className="text-[10px]">
                    {draftCount} Draft Polygon(s) Pending Publish
                  </Badge>
                )}
              </div>
              <p className="text-xs text-white/50">
                Draw, edit, validate, and publish SRID 4326 GeoJSON polygons. Invalid or self-intersecting rings are blocked automatically.
              </p>
            </div>
            {canPublishInScope && (
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={publishSummary}
                  onChange={(e) => setPublishSummary(e.target.value)}
                  placeholder="Publish summary..."
                  className="w-48 text-xs h-9"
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

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <select
              value={activeDistrictId}
              onChange={(e) => {
                setSelectedDistrictId(e.target.value);
                setSelectedAreaId('');
                setDraftVertices([]);
                setEditingGeomId(null);
              }}
              className="h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              {districts.map((d) => (
                <option key={d.id} value={d.id}>{d.displayName || d.name} ({d.state})</option>
              ))}
            </select>

            <select
              value={activeAreaId}
              onChange={(e) => {
                setSelectedAreaId(e.target.value);
                setDraftVertices([]);
                setEditingGeomId(null);
              }}
              className="h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
            >
              {serviceAreas.length === 0 ? (
                <option value="">No service areas in district</option>
              ) : (
                serviceAreas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({(a.geometries || []).length} poly)
                  </option>
                ))
              )}
            </select>

            {canEdit && (
              <Button
                size="sm"
                variant={isDrawing ? 'destructive' : 'outline'}
                onClick={() => {
                  setIsDrawing((v) => !v);
                  if (!isDrawing) {
                    setEditingGeomId(null);
                    setDraftVertices([]);
                    setGeoJsonText('');
                  }
                }}
              >
                <PenTool className="h-3.5 w-3.5 mr-1.5" />
                {isDrawing ? 'Stop Drawing' : 'Draw New Polygon'}
              </Button>
            )}

            {canEdit && (
              <label className="h-10 px-3 rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.06] text-xs text-white flex items-center justify-center gap-1.5 cursor-pointer">
                <Upload className="h-3.5 w-3.5" />
                <span>Import GeoJSON</span>
                <input type="file" accept=".json,.geojson" onChange={handleFileUpload} className="hidden" />
              </label>
            )}
          </div>

          {/* Accessible Color Legend */}
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-white/70 pt-1">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" /> Enabled Zone
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" /> Disabled / Suspended Zone
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-cyan-500" /> Unpublished Draft
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-purple-500" /> Selected / Editing
            </span>
          </div>
        </CardContent>
      </Card>

      {/* Map + Side Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <Card className="xl:col-span-2 border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="relative h-[420px] sm:h-[500px] w-full bg-[#090910]">
            <div ref={mapContainerRef} className="h-full w-full" />
            {mapError && (
              <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-[#0a0a12]/90 space-y-2">
                <AlertTriangle className="h-7 w-7 text-amber-400" />
                <p className="text-xs font-semibold text-white">{mapError}</p>
                <p className="text-[11px] text-white/50 max-w-md">
                  Configure <code className="text-purple-300">NEXT_PUBLIC_GOOGLE_MAPS_API_KEY</code> for interactive map drawing. You can still paste or upload GeoJSON polygons and run backend validation on the right panel.
                </p>
              </div>
            )}
            {isDrawing && mapReady && (
              <div className="absolute top-3 left-3 z-10 px-3 py-1.5 rounded-xl bg-purple-600/90 text-white text-xs font-semibold shadow-lg">
                Drawing Mode: Click map to add polygon vertices ({draftVertices.length} pts)
              </div>
            )}
          </div>
        </Card>

        {/* Inspector & Polygon Editor */}
        <div className="space-y-4 min-w-0">
          <Card className="border-white/10 bg-white/[0.02]">
            <CardHeader className="pb-2">
              <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
                {editingGeomId ? 'Edit Polygon Geometry' : 'Polygon Editor & Validator'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] text-white/45 uppercase block">Polygon Label</label>
                  <Input value={polyName} onChange={(e) => setPolyName(e.target.value)} placeholder={activeArea?.name || 'Zone Polygon'} />
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] text-white/45 uppercase block">Priority</label>
                  <Input type="number" value={priority} onChange={(e) => setPriority(e.target.value)} />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] text-white/45 uppercase block">
                  GeoJSON (lng, lat order • Polygon / MultiPolygon)
                </label>
                <textarea
                  rows={6}
                  value={geoJsonText}
                  onChange={(e) => {
                    setGeoJsonText(e.target.value);
                    setValidationResult(null);
                  }}
                  placeholder='{"type":"Polygon","coordinates":[[[76.61,12.29],[76.64,12.29],[76.64,12.31],[76.61,12.31],[76.61,12.29]]]}'
                  className="w-full rounded-xl bg-black/40 border border-white/10 p-2.5 font-mono text-[11px] text-white/90 outline-none focus:border-white/30"
                />
              </div>

              {canEdit && (
                <label className="flex items-center gap-2 text-xs text-white/75 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={saveAsDraft}
                    onChange={(e) => setSaveAsDraft(e.target.checked)}
                    className="rounded border-white/20"
                  />
                  <span>Save as Draft (preview before publishing)</span>
                </label>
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
                    <span>{validationResult.valid ? 'Geometry Valid' : 'Invalid Geometry'}</span>
                  </div>
                  {(validationResult.errors || []).map((err, i) => (
                    <p key={i}>• {err}</p>
                  ))}
                  {(validationResult.warnings || []).map((w, i) => (
                    <p key={i} className="text-amber-300">⚠ {w}</p>
                  ))}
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
                {canEdit && (
                  <Button
                    size="sm"
                    onClick={() => savePolygonMutation.mutate()}
                    isLoading={savePolygonMutation.isPending}
                    disabled={!activeAreaId}
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    {editingGeomId ? 'Update Polygon' : saveAsDraft ? 'Save Draft' : 'Save & Publish'}
                  </Button>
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
              {activeGeometries.length === 0 ? (
                <p className="text-white/40">No ServiceAreaGeometry polygons configured yet.</p>
              ) : (
                activeGeometries.map((g: any) => (
                  <div key={g.id} className="p-2.5 rounded-xl border border-white/10 bg-black/30 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-white truncate">{g.name || 'Polygon'}</span>
                        <Badge variant={g.isDraft ? 'warning' : g.isActive ? 'success' : 'secondary'} className="text-[9px]">
                          {g.isDraft ? 'DRAFT' : g.isActive ? 'PUBLISHED' : 'DISABLED'}
                        </Badge>
                      </div>
                      <p className="text-[10px] text-white/45">
                        Priority {g.priority} • {g.areaSqMeters ? `${Math.round(g.areaSqMeters / 10000) / 100} km²` : 'SRID 4326'}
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
                            setSaveAsDraft(Boolean(g.isDraft));
                            setGeoJsonText(JSON.stringify(g.geoJson, null, 2));
                            setDraftVertices(geoJsonToVertices(g.geoJson));
                            setIsDrawing(false);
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
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
