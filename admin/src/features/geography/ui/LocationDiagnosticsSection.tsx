'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { cityApi } from '../../cities/api/cityApi';
import { ATLAS_DARK_MAP_STYLES, loadGoogleMapsBrowserApi } from '@/lib/googleMaps';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { useUIStore } from '@/lib/store/uiStore';
import { AlertTriangle, CheckCircle2, Compass, Search, XCircle } from 'lucide-react';

export function LocationDiagnosticsSection() {
  const { showToast } = useUIStore();
  const mapRef = useRef<HTMLDivElement | null>(null);
  const gMapRef = useRef<any>(null);
  const markerRef = useRef<any>(null);
  const circleRef = useRef<any>(null);

  const [lat, setLat] = useState('12.2958');
  const [lng, setLng] = useState('76.6394');
  const [accuracyMeters, setAccuracyMeters] = useState('15');
  const [locationSource, setLocationSource] = useState<'DEVICE_GPS' | 'MAP_PIN' | 'PLACE_SEARCH'>('DEVICE_GPS');
  const [userRole, setUserRole] = useState<'CUSTOMER' | 'SELLER' | 'DELIVERY'>('CUSTOMER');
  const [postalCode, setPostalCode] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [placeSuggestions, setPlaceSuggestions] = useState<any[]>([]);
  const [placeId, setPlaceId] = useState('');
  const [result, setResult] = useState<any>(null);
  const [mapReady, setMapReady] = useState(false);

  const { data: logsData, refetch: refetchLogs } = useQuery({
    queryKey: ['location-diagnostic-logs'],
    queryFn: () => cityApi.getLocationDiagnostics({ limit: 25 }),
  });

  useEffect(() => {
    let mounted = true;
    loadGoogleMapsBrowserApi()
      .then((g) => {
        if (!mounted || !mapRef.current) return;
        const map = new g.maps.Map(mapRef.current, {
          center: { lat: 12.2958, lng: 76.6394 },
          zoom: 13,
          styles: ATLAS_DARK_MAP_STYLES,
          streetViewControl: false,
        });
        gMapRef.current = map;
        setMapReady(true);
        map.addListener('click', (evt: any) => {
          if (!evt?.latLng) return;
          setLat(evt.latLng.lat().toFixed(7));
          setLng(evt.latLng.lng().toFixed(7));
          setPlaceId('');
        });
      })
      .catch(() => setMapReady(false));
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !gMapRef.current || !window.google?.maps) return;
    const nLat = Number(lat);
    const nLng = Number(lng);
    if (!Number.isFinite(nLat) || !Number.isFinite(nLng)) return;
    const gMaps = window.google.maps as any;
    const pos = { lat: nLat, lng: nLng };

    if (!markerRef.current) {
      markerRef.current = new gMaps.Marker({ position: pos, map: gMapRef.current });
    } else {
      markerRef.current.setPosition(pos);
    }

    const acc = Number(accuracyMeters);
    if (circleRef.current) {
      circleRef.current.setMap(null);
      circleRef.current = null;
    }
    if (locationSource === 'DEVICE_GPS' && Number.isFinite(acc) && acc > 0 && gMaps.Circle) {
      circleRef.current = new gMaps.Circle({
        map: gMapRef.current,
        center: pos,
        radius: acc,
        strokeColor: acc > 50 ? '#f59e0b' : '#38bdf8',
        strokeOpacity: 0.85,
        strokeWeight: 1.5,
        fillColor: acc > 50 ? '#f59e0b' : '#38bdf8',
        fillOpacity: 0.14,
      });
    }
    gMapRef.current.panTo(pos);
  }, [mapReady, lat, lng, accuracyMeters, locationSource]);

  const searchMutation = useMutation({
    mutationFn: (q: string) => cityApi.searchPlaces(q),
    onSuccess: (res) => setPlaceSuggestions(res?.results || []),
    onError: (e: any) => showToast(e?.message || 'Place search failed', 'error'),
  });

  const runCheckMutation = useMutation({
    mutationFn: () =>
      cityApi.diagnoseCoverage({
        lat: lat.trim() ? Number(lat) : undefined,
        lng: lng.trim() ? Number(lng) : undefined,
        accuracyMeters: accuracyMeters.trim() ? Number(accuracyMeters) : undefined,
        postalCode: postalCode.trim() || undefined,
        placeId: placeId.trim() || undefined,
        locationSource,
        userRole,
      }),
    onSuccess: (res) => {
      setResult(res);
      refetchLogs();
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const handleSelectPlace = async (suggestion: any) => {
    try {
      const res = await cityApi.getPlaceDetails(suggestion.placeId);
      if (res?.place) {
        setLat(String(res.place.latitude));
        setLng(String(res.place.longitude));
        setPlaceId(res.place.placeId);
        setLocationSource('PLACE_SEARCH');
        setPostalCode(res.place.postalCode || '');
        setPlaceSuggestions([]);
        setSearchQuery(res.place.formattedAddress || suggestion.formattedAddress);
      }
    } catch (e: any) {
      showToast(e?.message || 'Could not resolve place details', 'error');
    }
  };

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-bold text-white flex items-center gap-2">
            <Compass className="h-4 w-4 text-purple-400" />
            Location & Serviceability Decision Diagnostics
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Place Search */}
          <div className="space-y-1.5">
            <label className="text-[10px] font-bold uppercase text-white/45 block">
              Search Address / Locality (Places API)
            </label>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
                <Input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search address or landmark..."
                  className="pl-8 text-xs"
                />
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => searchQuery.trim().length >= 2 && searchMutation.mutate(searchQuery.trim())}
                isLoading={searchMutation.isPending}
              >
                Search Places
              </Button>
            </div>
            {placeSuggestions.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#10101a] divide-y divide-white/5">
                {placeSuggestions.map((s) => (
                  <button
                    key={s.placeId}
                    type="button"
                    onClick={() => handleSelectPlace(s)}
                    className="w-full text-left px-3 py-2 text-xs text-white/85 hover:bg-white/5 cursor-pointer"
                  >
                    <p className="font-semibold">{s.mainText || s.formattedAddress}</p>
                    <p className="text-[10px] text-white/45">{s.secondaryText || s.formattedAddress}</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Responsive Parameter Inputs (zero cramping) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Latitude</label>
              <Input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="12.2958" className="font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Longitude</label>
              <Input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="76.6394" className="font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">GPS Accuracy (metres)</label>
              <Input
                type="number"
                value={accuracyMeters}
                onChange={(e) => setAccuracyMeters(e.target.value)}
                placeholder="e.g. 100"
                className="font-mono text-xs"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">PIN Code (Optional)</label>
              <Input value={postalCode} onChange={(e) => setPostalCode(e.target.value)} placeholder="570001" className="font-mono text-xs" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Acquisition Source</label>
              <select
                value={locationSource}
                onChange={(e) => setLocationSource(e.target.value as any)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="DEVICE_GPS">DEVICE_GPS (Accuracy Guard Active)</option>
                <option value="MAP_PIN">MAP_PIN (Confirmed Exact Pin)</option>
                <option value="PLACE_SEARCH">PLACE_SEARCH (Google Places)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] font-bold uppercase text-white/45 block">Role</label>
              <select
                value={userRole}
                onChange={(e) => setUserRole(e.target.value as any)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="CUSTOMER">CUSTOMER</option>
                <option value="SELLER">SELLER</option>
                <option value="DELIVERY">DELIVERY</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => runCheckMutation.mutate()} isLoading={runCheckMutation.isPending}>
              Run Serviceability Diagnostic
            </Button>
            <Button size="sm" variant="outline" onClick={() => { setAccuracyMeters('100'); setLocationSource('DEVICE_GPS'); }}>
              Simulate 100m GPS
            </Button>
            <Button size="sm" variant="outline" onClick={() => { setAccuracyMeters('12'); setLocationSource('DEVICE_GPS'); }}>
              Simulate 12m GPS
            </Button>
            <Button size="sm" variant="outline" onClick={() => { setLocationSource('MAP_PIN'); }}>
              Confirm as Map Pin
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Mini Map Preview */}
        <Card className="border-white/10 bg-white/[0.02] overflow-hidden">
          <div className="h-72 w-full bg-[#090910] relative">
            <div ref={mapRef} className="h-full w-full" />
            {!mapReady && (
              <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-white/45">
                Interactive diagnostic map requires NEXT_PUBLIC_GOOGLE_MAPS_API_KEY. Coordinates & accuracy diagnostics below run via backend.
              </div>
            )}
          </div>
        </Card>

        {/* Full Decision Explanation */}
        <Card className="border-white/10 bg-white/[0.02]">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
              Decision Explanation
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs space-y-3">
            {!result ? (
              <p className="text-white/45 py-8 text-center">Run a diagnostic check to inspect exact polygon, hierarchy, and accuracy reasoning.</p>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-white/10 bg-black/30">
                  <div className="flex items-center gap-2">
                    {result.serviceable ? (
                      <CheckCircle2 className="h-5 w-5 text-emerald-400" />
                    ) : result.status === 'LOCATION_VERIFICATION_REQUIRED' ? (
                      <AlertTriangle className="h-5 w-5 text-amber-400" />
                    ) : (
                      <XCircle className="h-5 w-5 text-rose-400" />
                    )}
                    <div>
                      <p className="font-bold text-white">{result.status}</p>
                      <p className="text-[11px] text-white/60">{result.reason}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className="text-[10px]">
                    Config v{result.configurationVersion || result.configVersion}
                  </Badge>
                </div>

                <p className="text-white/80 leading-relaxed">{result.message}</p>

                {result.overlapDiagnostic && (
                  <div className="p-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-rose-200 text-[11px]">
                    <strong>Overlap Conflict:</strong> {result.overlapDiagnostic}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="p-2 rounded-lg bg-black/25 min-w-0">
                    <span className="text-white/40 block">Exact Input Coords</span>
                    <span className="font-mono text-white break-all">
                      {result.location?.selectedLatitude ?? '—'}, {result.location?.selectedLongitude ?? '—'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-black/25 min-w-0">
                    <span className="text-white/40 block">GPS Accuracy / Edge Dist</span>
                    <span className="font-mono text-white break-words">
                      ±{result.location?.accuracyMeters ?? '—'}m ({result.location?.accuracyTier}) / edge {result.boundaryDistanceMeters ?? '—'}m
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-black/25 min-w-0">
                    <span className="text-white/40 block">Matched State / District</span>
                    <span className="text-white break-words">
                      {result.hierarchy?.state?.name || result.state || '—'} ({String(result.hierarchy?.state?.isActive ?? '—')}) / {result.hierarchy?.district?.name || result.district || '—'} ({String(result.hierarchy?.district?.isActive ?? '—')})
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-black/25 min-w-0">
                    <span className="text-white/40 block">Matched Town / Locality</span>
                    <span className="text-white break-words">
                      {result.hierarchy?.town?.name || '—'} / {result.hierarchy?.locality?.name || result.locality || '—'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-black/25 sm:col-span-2 min-w-0">
                    <span className="text-white/40 block">Matched Service Area Polygon</span>
                    <span className="text-white break-words">
                      {result.matchedArea
                        ? `${result.matchedArea.name} (priority ${result.matchedArea.priority}, policy ${result.matchedArea.boundaryPolicy}, active=${result.matchedArea.isActive}, effective=${result.matchedArea.effectiveActive})`
                        : 'None'}
                    </span>
                  </div>
                  <div className="p-2 rounded-lg bg-black/25 sm:col-span-2 min-w-0">
                    <span className="text-white/40 block">Resolved Address ({result.addressResolutionStatus})</span>
                    <span className="text-white/85 break-words">
                      {result.resolvedAddress?.formattedAddress || 'No formatted address resolved'}
                    </span>
                  </div>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Diagnostic Telemetry */}
      <Card className="border-white/10 bg-white/[0.02]">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs font-bold uppercase tracking-wider text-white/75">
            Recent Location Diagnostic Logs
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-1.5 text-xs">
            {(logsData?.items || []).slice(0, 12).map((item: any) => (
              <div key={item.id} className="p-2.5 rounded-xl bg-black/25 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={item.serviceabilityStatus === 'AVAILABLE' ? 'success' : item.serviceabilityStatus === 'LOCATION_VERIFICATION_REQUIRED' ? 'warning' : 'secondary'} className="text-[9px]">
                    {item.serviceabilityStatus}
                  </Badge>
                  <span className="font-mono text-[11px] text-white/80">
                    {item.latitude ?? '—'}, {item.longitude ?? '—'} (±{item.accuracyMeters ?? '—'}m)
                  </span>
                  <span className="text-white/50">{item.appSource} • {item.acquisitionMethod}</span>
                  {item.failureReason && <span className="text-amber-300">{item.failureReason}</span>}
                </div>
                <span className="text-[10px] text-white/40">{new Date(item.createdAt).toLocaleString()}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
