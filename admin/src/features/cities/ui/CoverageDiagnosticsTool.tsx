"use client";

import React, { useState } from 'react';
import { cityApi } from '../api/cityApi';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Badge } from '@/shared/components/Badge';
import { Search, CheckCircle2, AlertTriangle, HelpCircle, MapPin, Compass, Activity, RefreshCw } from 'lucide-react';

interface CoverageDiagnosticsToolProps {
  defaultState?: string;
  defaultDistrict?: string;
}

export function CoverageDiagnosticsTool({ defaultState = '', defaultDistrict = '' }: CoverageDiagnosticsToolProps) {
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState<any[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  const [lat, setLat] = useState('');
  const [lng, setLng] = useState('');
  const [accuracyMeters, setAccuracyMeters] = useState('');
  const [state, setState] = useState(defaultState);
  const [district, setDistrict] = useState(defaultDistrict);
  const [locality, setLocality] = useState('');
  const [postalCode, setPostalCode] = useState('');
  const [userRole, setUserRole] = useState<'CUSTOMER' | 'SELLER' | 'DELIVERY'>('CUSTOMER');

  const [isTesting, setIsTesting] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [recentLogs, setRecentLogs] = useState<any[] | null>(null);
  const [isLoadingLogs, setIsLoadingLogs] = useState(false);

  const handleLoadLogs = async () => {
    setIsLoadingLogs(true);
    try {
      const res = await cityApi.getLocationDiagnostics({ limit: 15 });
      setRecentLogs(res?.items || []);
    } catch {
      setRecentLogs([]);
    } finally {
      setIsLoadingLogs(false);
    }
  };

  const handleSearchPlaces = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!placeQuery.trim()) return;
    setIsSearching(true);
    try {
      const q = defaultDistrict && !placeQuery.toLowerCase().includes(defaultDistrict.toLowerCase())
        ? `${placeQuery.trim()}, ${defaultDistrict}`
        : placeQuery.trim();
      const res = await cityApi.searchPlaces(q);
      setPlaceResults(res?.results || []);
    } catch {
      setPlaceResults([]);
    } finally {
      setIsSearching(false);
    }
  };

  const handleSelectPlace = async (p: any) => {
    setPlaceResults([]);
    setIsTesting(true);
    setError(null);
    try {
      const details = await cityApi.getPlaceDetails(p.placeId);
      const place = details?.place || details;
      if (place) {
        if (place.latitude !== undefined) setLat(String(place.latitude));
        if (place.longitude !== undefined) setLng(String(place.longitude));
        if (place.state) setState(place.state);
        if (place.district) setDistrict(place.district);
        if (place.area || place.locality) setLocality(place.area || place.locality);
        if (place.postalCode) setPostalCode(place.postalCode);

        const diag = await cityApi.diagnoseCoverage({
          lat: place.latitude,
          lng: place.longitude,
          state: place.state,
          district: place.district || place.city,
          city: place.city,
          locality: place.area || place.locality,
          postalCode: place.postalCode,
          address: place.formattedAddress,
          placeId: place.placeId,
          locationSource: 'GOOGLE_PLACES',
          userRole,
        });
        setResult(diag);
      }
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Diagnostics check failed.');
    } finally {
      setIsTesting(false);
    }
  };

  const handleRunDiagnostics = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsTesting(true);
    setError(null);
    try {
      const hasCoords = Boolean(lat.trim() && lng.trim());
      const diag = await cityApi.diagnoseCoverage({
        lat: lat.trim() ? Number(lat.trim()) : undefined,
        lng: lng.trim() ? Number(lng.trim()) : undefined,
        accuracyMeters: accuracyMeters.trim() ? Number(accuracyMeters.trim()) : undefined,
        locationSource: accuracyMeters.trim() ? 'DEVICE_GPS' : 'MAP_PIN_SELECTED',
        state: hasCoords ? undefined : state.trim() || undefined,
        district: hasCoords ? undefined : district.trim() || undefined,
        locality: hasCoords ? undefined : locality.trim() || undefined,
        postalCode: hasCoords ? undefined : postalCode.trim() || undefined,
        userRole,
      });
      setResult(diag);
    } catch (err: any) {
      setError(err?.response?.data?.message || err?.message || 'Diagnostics check failed.');
    } finally {
      setIsTesting(false);
    }
  };

  const statusBadgeVariant = (status?: string) => {
    if (status === 'AVAILABLE') return 'success';
    if (status === 'DISABLED') return 'warning';
    if (status === 'UNCONFIGURED') return 'destructive';
    return 'secondary';
  };

  return (
    <div className="space-y-4">
      <div className="p-4 rounded-2xl border border-white/10 bg-white/[0.02] space-y-3">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Compass className="h-4 w-4 text-purple-400" />
            Coverage & Serviceability Diagnostics
          </h3>
          <p className="text-[11px] text-white/50 mt-0.5">
            Enter coordinates directly (resolved live via Google Maps & Polygon Engine) or test any place/locality/PIN without recording customer requests.
          </p>
        </div>

        {/* Google Places quick lookup */}
        <div className="relative">
          <form onSubmit={handleSearchPlaces} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-white/40" />
              <Input
                value={placeQuery}
                onChange={(e) => setPlaceQuery(e.target.value)}
                placeholder="Search e.g. Vivekananda Nagar, Mysuru..."
                className="pl-9 text-xs"
              />
            </div>
            <Button type="submit" size="sm" variant="outline" isLoading={isSearching}>
              Lookup Place
            </Button>
          </form>
          {placeResults.length > 0 && (
            <div className="absolute left-0 right-0 mt-1 z-30 rounded-xl border border-white/15 bg-[#12121e] shadow-2xl max-h-48 overflow-y-auto divide-y divide-white/5">
              {placeResults.map((p: any, i: number) => (
                <button
                  key={p.placeId || i}
                  type="button"
                  onClick={() => handleSelectPlace(p)}
                  className="w-full text-left px-3 py-2 text-xs text-white/85 hover:bg-white/5 flex items-center justify-between gap-2"
                >
                  <span className="truncate">{p.formattedAddress || p.mainText}</span>
                  <span className="text-[10px] text-purple-300 shrink-0">Test</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Direct coordinates & structured input */}
        <form onSubmit={handleRunDiagnostics} className="grid grid-cols-2 sm:grid-cols-7 gap-2 pt-1 items-end">
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Latitude</label>
            <Input value={lat} onChange={(e) => setLat(e.target.value)} placeholder="12.2882" className="text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Longitude</label>
            <Input value={lng} onChange={(e) => setLng(e.target.value)} placeholder="76.6264" className="text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">GPS Acc (m)</label>
            <Input value={accuracyMeters} onChange={(e) => setAccuracyMeters(e.target.value)} placeholder="Optional" className="text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Locality</label>
            <Input value={locality} onChange={(e) => setLocality(e.target.value)} placeholder="Optional if coords" className="text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">PIN Code</label>
            <Input value={postalCode} onChange={(e) => setPostalCode(e.target.value)} placeholder="Optional" className="text-xs" />
          </div>
          <div>
            <label className="text-[10px] font-bold text-white/40 uppercase block mb-1">Role</label>
            <select
              value={userRole}
              onChange={(e) => setUserRole(e.target.value as any)}
              className="w-full bg-[#14141f] border border-white/15 rounded-xl px-2.5 py-2 text-xs text-white outline-none"
            >
              <option value="CUSTOMER">Customer</option>
              <option value="SELLER">Seller</option>
              <option value="DELIVERY">Delivery</option>
            </select>
          </div>
          <Button type="submit" size="sm" isLoading={isTesting} className="w-full">
            Run Test
          </Button>
        </form>
      </div>

      {error && (
        <div className="p-3 rounded-xl border border-rose-500/20 bg-rose-500/10 text-rose-300 text-xs">{error}</div>
      )}

      {result && (
        <div className="p-4 rounded-2xl border border-white/10 bg-white/[0.02] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div className="flex items-center gap-2">
              {result.serviceable ? (
                <CheckCircle2 className="h-5 w-5 text-emerald-400" />
              ) : result.status === 'UNCONFIGURED' ? (
                <HelpCircle className="h-5 w-5 text-rose-400" />
              ) : (
                <AlertTriangle className="h-5 w-5 text-amber-400" />
              )}
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-white">Final Status:</span>
                  <Badge variant={statusBadgeVariant(result.status)} className="text-[10px]">
                    {result.status}
                  </Badge>
                  <span className="text-[10px] font-mono text-white/50">Reason: {result.reason}</span>
                </div>
                <p className="text-xs text-white/70 mt-0.5">{result.message}</p>
              </div>
            </div>
            <span className="text-[10px] font-mono text-white/40">
              v{result.configurationVersion} {result.requestId ? `• ${result.requestId.slice(0, 12)}` : ''}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01] space-y-1">
              <span className="text-[10px] font-bold text-white/40 uppercase block">Resolved Address & Components</span>
              <p className="text-white/90 font-semibold">
                {result.resolvedAddress?.formattedAddress ||
                  [result.locality, result.town, result.district, result.state, result.pincode].filter(Boolean).join(', ') ||
                  'N/A'}
              </p>
              <p className="text-[11px] text-white/60 leading-relaxed">
                Door/House: <strong>{(result.resolvedAddress as any)?.houseNumber || 'N/A'}</strong> • Building:{' '}
                <strong>{(result.resolvedAddress as any)?.buildingName || 'N/A'}</strong> • Flat:{' '}
                <strong>{(result.resolvedAddress as any)?.apartment || 'N/A'}</strong> • Road:{' '}
                <strong>{(result.resolvedAddress as any)?.street || result.resolvedAddress?.road || 'N/A'}</strong>
                <br />
                Neighbourhood: <strong>{(result.resolvedAddress as any)?.neighborhood || result.resolvedAddress?.neighbourhood || 'N/A'}</strong> • Sublocality:{' '}
                <strong>{result.resolvedAddress?.sublocality || result.locality || 'N/A'}</strong>
                {(result.resolvedAddress as any)?.establishment ? (
                  <>
                    {' '}
                    • Establishment: <strong>{(result.resolvedAddress as any).establishment}</strong>
                  </>
                ) : null}
                <br />
                State: <strong>{result.state || 'N/A'}</strong> • District: <strong>{result.district || 'N/A'}</strong> • Town:{' '}
                <strong>{result.town || 'N/A'}</strong> • Locality: <strong>{result.locality || 'N/A'}</strong> • PIN:{' '}
                <strong>{result.pincode || 'N/A'}</strong>
                {(result as any).addressResolutionStatus ? (
                  <>
                    {' '}
                    • Resolution: <strong>{(result as any).addressResolutionStatus}</strong>
                  </>
                ) : null}
              </p>
              {result.coordinates && (
                <p className="text-[10px] font-mono text-white/50">
                  Selected: {result.coordinates.lat}, {result.coordinates.lng}
                  {(result as any).location?.originalLatitude != null && (result as any).location?.originalLongitude != null
                    ? ` • Original: ${(result as any).location.originalLatitude}, ${(result as any).location.originalLongitude}`
                    : ''}
                  {result.gpsAccuracyMeters ? ` • Acc: ${result.gpsAccuracyMeters}m` : ''}
                  {result.locationSource ? ` • Source: ${result.locationSource}` : ''}
                </p>
              )}
            </div>

            <div className="p-3 rounded-xl border border-white/5 bg-white/[0.01] space-y-1.5">
              <span className="text-[10px] font-bold text-white/40 uppercase block">Hierarchy Evaluation</span>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant={result.hierarchyStatus?.stateActive ? 'success' : 'secondary'} className="text-[9px]">
                  State: {result.hierarchyStatus?.stateActive ? 'ON' : 'OFF'}
                </Badge>
                <Badge variant={result.hierarchyStatus?.districtActive ? 'success' : 'secondary'} className="text-[9px]">
                  District: {result.hierarchyStatus?.districtActive ? 'ON' : 'OFF'}
                </Badge>
                <Badge
                  variant={result.hierarchyStatus?.townActive === null ? 'outline' : result.hierarchyStatus?.townActive ? 'success' : 'secondary'}
                  className="text-[9px]"
                >
                  Town: {result.hierarchyStatus?.townActive === null ? 'N/A' : result.hierarchyStatus?.townActive ? 'ON' : 'OFF'}
                </Badge>
                <Badge
                  variant={result.hierarchyStatus?.localityActive === null ? 'outline' : result.hierarchyStatus?.localityActive ? 'success' : 'secondary'}
                  className="text-[9px]"
                >
                  Locality: {result.hierarchyStatus?.localityActive === null ? 'N/A' : result.hierarchyStatus?.localityActive ? 'ON' : 'OFF'}
                </Badge>
                <Badge
                  variant={result.hierarchyStatus?.serviceAreaActive === null ? 'outline' : result.hierarchyStatus?.serviceAreaActive ? 'success' : 'secondary'}
                  className="text-[9px]"
                >
                  Service Area: {result.hierarchyStatus?.serviceAreaActive === null ? 'None' : result.hierarchyStatus?.serviceAreaActive ? 'ON' : 'OFF'}
                </Badge>
              </div>
              {result.matchedServiceArea ? (
                <p className="text-[11px] text-emerald-300/90 pt-1 flex items-center gap-1">
                  <MapPin className="h-3 w-3" />
                  Matched Area: <strong>{result.matchedServiceArea.name}</strong> ({result.matchedServiceArea.boundaryMatchType})
                </p>
              ) : (
                <p className="text-[11px] text-rose-300/80 pt-1">No matching geographic service area found.</p>
              )}
            </div>
          </div>

          {Array.isArray(result.overlappingServiceAreas) && result.overlappingServiceAreas.length > 1 && (
            <div className="p-2.5 rounded-xl border border-purple-500/20 bg-purple-500/5 text-[11px] text-purple-200">
              <strong>Overlapping Matches ({result.overlappingServiceAreas.length}):</strong>{' '}
              {result.overlappingServiceAreas.map((a: any) => `${a.name} (${a.effectiveActive ? 'ON' : 'OFF'}, prio=${a.priority})`).join(' → ')}
            </div>
          )}
        </div>
      )}

      {/* Recent Location Diagnostics Telemetry */}
      <div className="p-4 rounded-2xl border border-white/10 bg-white/[0.02] space-y-2.5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-cyan-400" />
            <span className="text-xs font-bold text-white">Recent Location & Serviceability Telemetry</span>
          </div>
          <Button type="button" size="sm" variant="outline" isLoading={isLoadingLogs} onClick={handleLoadLogs} className="text-[10px] h-7">
            <RefreshCw className="h-3 w-3 mr-1" /> {recentLogs ? 'Refresh' : 'Load Recent Checks'}
          </Button>
        </div>
        {recentLogs && recentLogs.length === 0 && (
          <p className="text-[11px] text-white/40">No recent location check telemetry recorded on this backend instance yet.</p>
        )}
        {recentLogs && recentLogs.length > 0 && (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[10px] text-white/75">
              <thead>
                <tr className="border-b border-white/10 text-white/40 uppercase">
                  <th className="py-1.5 pr-2">Time</th>
                  <th className="py-1.5 pr-2">App</th>
                  <th className="py-1.5 pr-2">Method</th>
                  <th className="py-1.5 pr-2">Coords / Acc</th>
                  <th className="py-1.5 pr-2">Result</th>
                  <th className="py-1.5">Area / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {recentLogs.map((log: any) => (
                  <tr key={log.requestId}>
                    <td className="py-1.5 pr-2 font-mono text-white/50">{new Date(log.timestamp).toLocaleTimeString()}</td>
                    <td className="py-1.5 pr-2 font-semibold">{log.appSource}</td>
                    <td className="py-1.5 pr-2 font-mono">{log.acquisitionMethod}</td>
                    <td className="py-1.5 pr-2 font-mono">
                      {log.latitude !== null ? `${log.latitude.toFixed(4)}, ${log.longitude.toFixed(4)}` : 'Text'}
                      {log.accuracyMeters ? ` (±${log.accuracyMeters}m)` : ''}
                    </td>
                    <td className="py-1.5 pr-2">
                      <Badge variant={statusBadgeVariant(log.serviceabilityStatus)} className="text-[8px]">
                        {log.serviceabilityStatus}
                      </Badge>
                    </td>
                    <td className="py-1.5">{log.matchedServiceAreaName || log.failureReason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
