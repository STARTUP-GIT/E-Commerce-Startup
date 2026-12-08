"use client";

import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { cityApi } from '@/features/cities/api/cityApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { ATLAS_DARK_MAP_STYLES, loadGoogleMapsBrowserApi } from '@/lib/googleMaps';
import {
  MessageSquare,
  Search,
  User,
  Store,
  X,
  MapPin,
  Plus,
  Link as LinkIcon,
  CopyMinus,
  RotateCcw,
  Trash2,
} from 'lucide-react';

function RequestMapInspectorModal({
  request,
  districts,
  onClose,
  onCreateArea,
  onAssignArea,
  isSubmitting,
}: {
  request: any;
  districts: any[];
  onClose: () => void;
  onCreateArea: (payload: any) => Promise<void>;
  onAssignArea: (payload: any) => Promise<void>;
  isSubmitting: boolean;
}) {
  const mapRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const overlaysRef = useRef<any[]>([]);

  const lat = request.latitude !== null && request.latitude !== undefined ? Number(request.latitude) : null;
  const lng = request.longitude !== null && request.longitude !== undefined ? Number(request.longitude) : null;

  const [mode, setMode] = useState<'CREATE' | 'ASSIGN'>('CREATE');
  const [polygon, setPolygon] = useState<Array<{ lat: number; lng: number }>>(() => {
    if (lat !== null && lng !== null && Number.isFinite(lat) && Number.isFinite(lng)) {
      const d = 0.008;
      return [
        { lat: Number((lat - d).toFixed(6)), lng: Number((lng - d).toFixed(6)) },
        { lat: Number((lat - d).toFixed(6)), lng: Number((lng + d).toFixed(6)) },
        { lat: Number((lat + d).toFixed(6)), lng: Number((lng + d).toFixed(6)) },
        { lat: Number((lat + d).toFixed(6)), lng: Number((lng - d).toFixed(6)) },
      ];
    }
    return [];
  });

  const matchedDistrict = districts.find(
    (d) => d.name?.toLowerCase() === String(request.district || request.city || '').toLowerCase()
  );
  const [selectedDistrictId, setSelectedDistrictId] = useState<string>(matchedDistrict?.id || districts[0]?.id || '');
  const [areaName, setAreaName] = useState<string>(request.locality || request.city || '');
  const [postalCodes, setPostalCodes] = useState<string>(request.postalCode || '');
  const [enableImmediately, setEnableImmediately] = useState<boolean>(false);
  const [existingAreaId, setExistingAreaId] = useState<string>('');
  const [addPostal, setAddPostal] = useState<boolean>(true);
  const [addAlias, setAddAlias] = useState<boolean>(true);
  const [mapReady, setMapReady] = useState(false);

  const { data: districtDetails } = useQuery({
    queryKey: ['district-details', selectedDistrictId],
    queryFn: () => cityApi.getDistrictDetails(selectedDistrictId),
    enabled: !!selectedDistrictId,
  });

  const districtAreas = districtDetails?.district?.serviceAreas || [];

  useEffect(() => {
    if (!existingAreaId && districtAreas.length > 0) {
      setExistingAreaId(districtAreas[0].id);
    }
  }, [districtAreas, existingAreaId]);

  useEffect(() => {
    let active = true;
    loadGoogleMapsBrowserApi()
      .then((google) => {
        if (!active || !mapRef.current) return;
        const center = lat !== null && lng !== null ? { lat, lng } : { lat: 12.2958, lng: 76.6394 };
        const map = new google.maps.Map(mapRef.current, {
          center,
          zoom: 14,
          styles: ATLAS_DARK_MAP_STYLES,
          mapTypeControl: false,
          streetViewControl: false,
        });
        mapInstanceRef.current = map;
        setMapReady(true);
        map.addListener('click', (evt: any) => {
          if (!evt.latLng) return;
          setPolygon((prev) => [
            ...prev,
            { lat: Number(evt.latLng.lat().toFixed(6)), lng: Number(evt.latLng.lng().toFixed(6)) },
          ]);
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [lat, lng]);

  useEffect(() => {
    if (!mapReady || !mapInstanceRef.current || !window.google?.maps) return;
    const gMaps = window.google.maps as any;
    const map = mapInstanceRef.current;
    overlaysRef.current.forEach((o) => o.setMap(null));
    overlaysRef.current = [];

    if (lat !== null && lng !== null) {
      const marker = new gMaps.Marker({
        position: { lat, lng },
        map,
        title: request.locality || request.address || 'Requested Location',
      });
      overlaysRef.current.push(marker);
    }

    for (const area of districtAreas) {
      const ring = area.boundaries?.polygon || area.polygonGeoJson?.coordinates?.[0];
      if (Array.isArray(ring) && ring.length >= 3) {
        const path = ring.map((pt: any) =>
          Array.isArray(pt) ? { lat: Number(pt[1]), lng: Number(pt[0]) } : { lat: Number(pt.lat), lng: Number(pt.lng) }
        );
        const existingPoly = new gMaps.Polygon({
          paths: path,
          strokeColor: area.isActive ? '#10b981' : '#f59e0b',
          strokeWeight: 1.5,
          fillColor: area.isActive ? '#10b981' : '#f59e0b',
          fillOpacity: 0.12,
          map,
        });
        overlaysRef.current.push(existingPoly);
      }
    }

    if (mode === 'CREATE' && polygon.length >= 3) {
      const draftPoly = new gMaps.Polygon({
        paths: polygon,
        strokeColor: '#a855f7',
        strokeWeight: 2.5,
        fillColor: '#a855f7',
        fillOpacity: 0.25,
        map,
      });
      overlaysRef.current.push(draftPoly);
    }
    if (mode === 'CREATE') {
      polygon.forEach((pt, idx) => {
        const vMarker = new gMaps.Marker({
          position: pt,
          map,
          draggable: true,
          label: { text: String(idx + 1), color: '#fff', fontSize: '10px', fontWeight: '700' },
          icon: {
            path: gMaps.SymbolPath.CIRCLE,
            scale: 8,
            fillColor: '#9333ea',
            fillOpacity: 1,
            strokeColor: '#fff',
            strokeWeight: 2,
          },
        });
        vMarker.addListener('dragend', () => {
          const p = vMarker.getPosition();
          if (p) {
            setPolygon((prev) =>
              prev.map((item, i) =>
                i === idx ? { lat: Number(p.lat().toFixed(6)), lng: Number(p.lng().toFixed(6)) } : item
              )
            );
          }
        });
        overlaysRef.current.push(vMarker);
      });
    }
  }, [mapReady, polygon, districtAreas, mode, lat, lng, request]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm">
      <div className="w-full max-w-4xl bg-[#0f0f18] border border-white/10 rounded-2xl p-5 space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <MapPin className="h-4 w-4 text-purple-400" />
              Inspect & Configure: {request.locality || request.city || request.district}
            </h3>
            <p className="text-[11px] text-white/50">
              {request.address || request.road || 'No formatted address'} • PIN: {request.postalCode || 'N/A'} •{' '}
              {lat !== null && lng !== null ? `${lat}, ${lng}` : 'No coordinates'}
            </p>
          </div>
          <button onClick={onClose} className="text-white/40 hover:text-white p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 rounded-xl overflow-hidden border border-white/10 h-[360px] bg-black">
            <div ref={mapRef} className="w-full h-full" />
          </div>

          <div className="space-y-3 p-3.5 rounded-xl border border-white/10 bg-white/[0.02]">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => setMode('CREATE')}
                className={`py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  mode === 'CREATE' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40' : 'bg-white/5 text-white/50'
                }`}
              >
                New Area
              </button>
              <button
                type="button"
                onClick={() => setMode('ASSIGN')}
                className={`py-1.5 rounded-lg text-[11px] font-bold cursor-pointer ${
                  mode === 'ASSIGN' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/40' : 'bg-white/5 text-white/50'
                }`}
              >
                Existing Area
              </button>
            </div>

            <div>
              <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">District</label>
              <select
                value={selectedDistrictId}
                onChange={(e) => setSelectedDistrictId(e.target.value)}
                className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
              >
                {districts.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.displayName || d.name} ({d.state})
                  </option>
                ))}
              </select>
            </div>

            {mode === 'CREATE' ? (
              <>
                <div>
                  <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Service Area Name</label>
                  <Input value={areaName} onChange={(e) => setAreaName(e.target.value)} className="text-xs" />
                </div>
                <div>
                  <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">PIN Codes</label>
                  <Input value={postalCodes} onChange={(e) => setPostalCodes(e.target.value)} placeholder="570023" className="text-xs" />
                </div>
                <div className="flex items-center justify-between text-xs py-1">
                  <span className="text-white/70">Enable immediately?</span>
                  <input
                    type="checkbox"
                    checked={enableImmediately}
                    onChange={(e) => setEnableImmediately(e.target.checked)}
                    className="h-4 w-4 accent-purple-500"
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="text-[10px] flex-1"
                    onClick={() => setPolygon((p) => p.slice(0, -1))}
                    disabled={polygon.length === 0}
                  >
                    <RotateCcw className="h-3 w-3 mr-1" /> Undo
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    className="text-[10px] text-rose-400"
                    onClick={() => setPolygon([])}
                    disabled={polygon.length === 0}
                  >
                    <Trash2 className="h-3 w-3 mr-1" /> Clear
                  </Button>
                </div>
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  isLoading={isSubmitting}
                  disabled={!areaName.trim() || polygon.length < 3}
                  onClick={() =>
                    onCreateArea({
                      districtId: selectedDistrictId || undefined,
                      serviceAreaName: areaName.trim(),
                      localityName: areaName.trim(),
                      postalCodes,
                      isActive: enableImmediately,
                      boundaries: polygon.length >= 3 ? { polygon } : undefined,
                    })
                  }
                >
                  <Plus className="h-3.5 w-3.5 mr-1" /> Create Service Area ({polygon.length} pts)
                </Button>
              </>
            ) : (
              <>
                <div>
                  <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Existing Service Area</label>
                  <select
                    value={existingAreaId}
                    onChange={(e) => setExistingAreaId(e.target.value)}
                    className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
                  >
                    {districtAreas.map((a: any) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.isActive ? 'ON' : 'OFF'})
                      </option>
                    ))}
                  </select>
                </div>
                <label className="flex items-center gap-2 text-xs text-white/70">
                  <input type="checkbox" checked={addPostal} onChange={(e) => setAddPostal(e.target.checked)} />
                  Add PIN {request.postalCode || 'N/A'} to area
                </label>
                <label className="flex items-center gap-2 text-xs text-white/70">
                  <input type="checkbox" checked={addAlias} onChange={(e) => setAddAlias(e.target.checked)} />
                  Add "{request.locality || 'locality'}" as alias
                </label>
                <Button
                  type="button"
                  size="sm"
                  className="w-full"
                  isLoading={isSubmitting}
                  disabled={!existingAreaId}
                  onClick={() =>
                    onAssignArea({
                      serviceAreaId: existingAreaId,
                      addPostalCode: addPostal,
                      addLocalityAlias: addAlias,
                    })
                  }
                >
                  <LinkIcon className="h-3.5 w-3.5 mr-1" /> Associate & Approve
                </Button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function LocationRequestsPage() {
  const queryClient = useQueryClient();
  const { showToast } = useUIStore();

  const [requestType, setRequestType] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [classification, setClassification] = useState<string>('');
  const [search, setSearch] = useState<string>('');
  const [selectedRequest, setSelectedRequest] = useState<any>(null);
  const [inspectingRequest, setInspectingRequest] = useState<any>(null);
  const [adminNotes, setAdminNotes] = useState<string>('');

  const { data, isLoading } = useQuery({
    queryKey: ['location-requests', { requestType, status, classification, search }],
    queryFn: () =>
      cityApi.listLocationRequests({
        requestType: requestType || undefined,
        status: status || undefined,
        classification: classification || undefined,
        search: search || undefined,
      }),
  });

  const { data: summaryData } = useQuery({
    queryKey: ['location-requests-summary'],
    queryFn: cityApi.getLocationRequestsSummary,
  });

  const { data: citiesData } = useQuery({
    queryKey: ['cities'],
    queryFn: cityApi.getCities,
  });

  const invalidateAll = () => {
    queryClient.invalidateQueries({ queryKey: ['location-requests'] });
    queryClient.invalidateQueries({ queryKey: ['location-requests-summary'] });
    queryClient.invalidateQueries({ queryKey: ['cities'] });
  };

  const updateMutation = useMutation({
    mutationFn: ({ id, status, adminNotes, priority }: any) =>
      cityApi.updateLocationRequest(id, { status, adminNotes, priority }),
    onSuccess: () => {
      showToast('Location request updated successfully', 'success');
      invalidateAll();
      setSelectedRequest(null);
    },
    onError: (err: any) => showToast(err.message || 'Failed to update request', 'error'),
  });

  const createFromReqMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: any }) =>
      cityApi.createServiceAreaFromRequest(id, payload),
    onSuccess: (res: any) => {
      showToast(res?.message || 'Service area created and request approved.', 'success');
      invalidateAll();
      setInspectingRequest(null);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || err.message || 'Failed to create area', 'error'),
  });

  const assignAreaMutation = useMutation({
    mutationFn: ({ id, payload }: { id: string; payload: any }) =>
      cityApi.assignRequestToArea(id, payload),
    onSuccess: (res: any) => {
      showToast(res?.message || 'Associated with existing service area.', 'success');
      invalidateAll();
      setInspectingRequest(null);
    },
    onError: (err: any) => showToast(err?.response?.data?.message || err.message || 'Failed to assign area', 'error'),
  });

  const dismissDupsMutation = useMutation({
    mutationFn: (id: string) => cityApi.dismissDuplicateRequests(id),
    onSuccess: (res: any) => {
      showToast(res?.message || 'Duplicate check complete', 'info');
      invalidateAll();
    },
    onError: (err: any) => showToast(err.message || 'Failed to dismiss duplicates', 'error'),
  });

  const requests = data?.requests || [];
  const counts = data?.counts || { total: 0, pending: 0, reviewed: 0, approved: 0, rejected: 0, unconfigured: 0 };
  const topSummaries = summaryData?.summary || [];
  const districts = citiesData?.cities || [];

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white/95 flex items-center gap-2.5">
            <MessageSquare className="h-6 w-6 text-purple-400" />
            Unknown Locations & Launch Requests
          </h1>
          <p className="text-xs text-white/45 mt-1">
            Inspect unmatched GPS/address selections from customers & sellers, draw geographic boundaries, and manage demand.
          </p>
        </div>
      </div>

      {topSummaries.length > 0 && (
        <Card className="border border-purple-500/20 bg-purple-500/[0.03]">
          <CardContent className="p-4">
            <span className="text-[10px] font-bold text-purple-300 uppercase tracking-wider block mb-2">
              Top Unconfigured & Requested Locations
            </span>
            <div className="flex flex-wrap gap-2">
              {topSummaries.slice(0, 8).map((item: any, i: number) => (
                <div key={i} className="px-2.5 py-1 rounded-lg bg-white/5 border border-white/10 text-xs flex items-center gap-2">
                  <span className="font-bold text-white">{item.locality ? `${item.locality}, ` : ''}{item.district}</span>
                  <span className="text-[10px] text-white/40 font-mono">({item.state})</span>
                  <Badge variant="secondary" className="text-[9px] py-0 px-1.5 bg-purple-500/20 text-purple-200">
                    {item.total} hits
                  </Badge>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-6 gap-3">
        <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01]">
          <span className="text-[10px] text-white/40 uppercase font-bold block">Total</span>
          <span className="text-xl font-black text-white mt-1 block">{counts.total}</span>
        </div>
        <div className="p-3 rounded-xl border border-cyan-500/20 bg-cyan-500/5">
          <span className="text-[10px] text-cyan-300/70 uppercase font-bold block">Unconfigured</span>
          <span className="text-xl font-black text-cyan-400 mt-1 block">{counts.unconfigured ?? 0}</span>
        </div>
        <div className="p-3 rounded-xl border border-amber-500/20 bg-amber-500/5">
          <span className="text-[10px] text-amber-300/60 uppercase font-bold block">Pending</span>
          <span className="text-xl font-black text-amber-400 mt-1 block">{counts.pending}</span>
        </div>
        <div className="p-3 rounded-xl border border-blue-500/20 bg-blue-500/5">
          <span className="text-[10px] text-blue-300/60 uppercase font-bold block">Reviewed</span>
          <span className="text-xl font-black text-blue-400 mt-1 block">{counts.reviewed}</span>
        </div>
        <div className="p-3 rounded-xl border border-emerald-500/20 bg-emerald-500/5">
          <span className="text-[10px] text-emerald-300/60 uppercase font-bold block">Approved</span>
          <span className="text-xl font-black text-emerald-400 mt-1 block">{counts.approved ?? counts.approvedForFuture}</span>
        </div>
        <div className="p-3 rounded-xl border border-rose-500/20 bg-rose-500/5">
          <span className="text-[10px] text-rose-300/60 uppercase font-bold block">Rejected</span>
          <span className="text-xl font-black text-rose-400 mt-1 block">{counts.rejected}</span>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-white/40" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search locality, road, address, PIN, city or district..."
            className="pl-9"
          />
        </div>

        <select
          value={classification}
          onChange={(e) => setClassification(e.target.value)}
          className="bg-[#14141f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
        >
          <option value="">All Classifications</option>
          <option value="UNCONFIGURED">Unconfigured Locations</option>
          <option value="MANUAL_REQUEST">Manual Launch Requests</option>
        </select>

        <select
          value={requestType}
          onChange={(e) => setRequestType(e.target.value)}
          className="bg-[#14141f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
        >
          <option value="">All Sources</option>
          <option value="CUSTOMER">Customer</option>
          <option value="SELLER">Seller</option>
          <option value="DELIVERY">Delivery</option>
        </select>

        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="bg-[#14141f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
        >
          <option value="">All Statuses</option>
          <option value="PENDING">Pending</option>
          <option value="REVIEWED">Reviewed</option>
          <option value="APPROVED">Approved</option>
          <option value="REJECTED">Rejected</option>
          <option value="DISMISSED">Dismissed</option>
        </select>
      </div>

      {isLoading ? (
        <div className="space-y-3">
          {Array.from({ length: 5 }).map((_, i) => (
            <Skeleton key={i} className="h-16 rounded-xl" />
          ))}
        </div>
      ) : requests.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-white/10 rounded-2xl bg-white/[0.01]">
          <MessageSquare className="h-10 w-10 text-white/15 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-white/70">No location requests found</h3>
        </div>
      ) : (
        <div className="space-y-3">
          {requests.map((req: any) => {
            const isCustomer = req.requestType === 'CUSTOMER';
            return (
              <Card key={req.id} className="border border-white/10 bg-white/[0.01] hover:border-white/20 transition-all">
                <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={isCustomer ? 'default' : 'warning'} className="text-[8px] py-0.5">
                        {isCustomer ? <User className="mr-1 h-2.5 w-2.5" /> : <Store className="mr-1 h-2.5 w-2.5" />}
                        {req.requestType}
                      </Badge>
                      <Badge variant={req.classification === 'UNCONFIGURED' ? 'destructive' : 'outline'} className="text-[8px] py-0.5">
                        {req.classification || 'UNCONFIGURED'}
                      </Badge>
                      <span className="text-xs font-bold text-white">
                        {[req.locality, req.city || req.district, req.state].filter(Boolean).join(', ')}
                      </span>
                      <Badge variant="secondary" className="text-[9px]">
                        {req.occurrenceCount || 1}x hits
                      </Badge>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/55">
                      {req.address && <span className="truncate max-w-md">{req.address}</span>}
                      {req.road && <span>Road: <strong className="text-white/80">{req.road}</strong></span>}
                      {req.postalCode && <span>PIN: <strong className="text-white/80">{req.postalCode}</strong></span>}
                      {req.latitude !== null && req.longitude !== null && (
                        <span className="font-mono text-[10px]">
                          ({Number(req.latitude).toFixed(5)}, {Number(req.longitude).toFixed(5)})
                        </span>
                      )}
                      <span>Source: {req.source || 'WEB'}</span>
                      <span>{req.requesterLabel || 'Identity Protected'}</span>
                      <span>Last: {new Date(req.lastRequestedAt || req.createdAt).toLocaleString()}</span>
                    </div>

                    {req.adminNotes && (
                      <p className="text-[11px] text-amber-300/80 bg-amber-500/10 px-2.5 py-1 rounded-md border border-amber-500/20 max-w-xl">
                        <strong>Admin Note:</strong> {req.adminNotes}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Button size="sm" variant="outline" className="text-xs" onClick={() => setInspectingRequest(req)}>
                      <MapPin className="h-3.5 w-3.5 mr-1" /> Inspect & Configure
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs text-white/60"
                      onClick={() => dismissDupsMutation.mutate(req.id)}
                      title="Dismiss duplicate nearby requests"
                    >
                      <CopyMinus className="h-3.5 w-3.5 mr-1" /> Dedup
                    </Button>
                    <select
                      value={req.status}
                      onChange={(e) => updateMutation.mutate({ id: req.id, status: e.target.value })}
                      className="bg-[#14141f] border border-white/10 rounded-xl px-2.5 py-1.5 text-xs text-white outline-none font-bold"
                    >
                      <option value="PENDING">PENDING</option>
                      <option value="REVIEWED">REVIEWED</option>
                      <option value="APPROVED">APPROVED</option>
                      <option value="APPROVED_FOR_FUTURE">APPROVE FOR FUTURE</option>
                      <option value="REJECTED">REJECT</option>
                      <option value="DISMISSED">DISMISS</option>
                    </select>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-xs text-white/60 hover:text-white"
                      onClick={() => {
                        setSelectedRequest(req);
                        setAdminNotes(req.adminNotes || '');
                      }}
                    >
                      Note
                    </Button>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {inspectingRequest && (
        <RequestMapInspectorModal
          request={inspectingRequest}
          districts={districts}
          onClose={() => setInspectingRequest(null)}
          isSubmitting={createFromReqMutation.isPending || assignAreaMutation.isPending}
          onCreateArea={async (payload) => {
            await createFromReqMutation.mutateAsync({ id: inspectingRequest.id, payload });
          }}
          onAssignArea={async (payload) => {
            await assignAreaMutation.mutateAsync({ id: inspectingRequest.id, payload });
          }}
        />
      )}

      {selectedRequest && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs">
          <div className="w-full max-w-md bg-[#0f0f18] border border-white/10 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">Add Admin Note</h3>
              <button onClick={() => setSelectedRequest(null)} className="text-white/40 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-white/50">
              Note for {selectedRequest.locality || selectedRequest.city || selectedRequest.district}, {selectedRequest.state}
            </p>
            <textarea
              value={adminNotes}
              onChange={(e) => setAdminNotes(e.target.value)}
              placeholder="Enter internal review note..."
              className="w-full bg-[#14141f] border border-white/10 rounded-xl p-3 text-xs text-white outline-none min-h-[90px]"
            />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelectedRequest(null)}>Cancel</Button>
              <Button
                size="sm"
                isLoading={updateMutation.isPending}
                onClick={() => updateMutation.mutate({ id: selectedRequest.id, adminNotes })}
              >
                Save Note
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
