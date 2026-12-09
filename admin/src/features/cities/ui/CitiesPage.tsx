"use client";

import React, { useState, Suspense } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams, useRouter } from 'next/navigation';
import { cityApi } from '../api/cityApi';
import { stateApi } from '../../states/api/stateApi';
import { Card, CardHeader, CardTitle, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { MapPin, Plus, Trash2, Filter, AlertCircle, Sliders, Search, Compass, List } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { DistrictDetailModal } from './DistrictDetailModal';
import { CoverageDiagnosticsTool } from './CoverageDiagnosticsTool';
import { RegionHierarchyDashboard } from './RegionHierarchyDashboard';

function CitiesForm() {
  const queryClient = useQueryClient();
  const params = useParams();
  const router = useRouter();
  const { showToast } = useUIStore();
  const [showForm, setShowForm] = useState(false);
  const [selectedDistrictId, setSelectedDistrictId] = useState<string | null>(null);
  const [districtSearch, setDistrictSearch] = useState('');
  const [viewMode, setViewMode] = useState<'districts' | 'hierarchy' | 'directory' | 'diagnostics'>('districts');
  const [dirSearch, setDirSearch] = useState('');
  const [dirStatus, setDirStatus] = useState<string>('');
  const [dirPostal, setDirPostal] = useState('');

  // Read stateName from dynamic path /[stateName]/districts
  const pathStateNameRaw = (params.stateName as string) || 'karnataka';
  
  // Format stateName nicely (first letter capitalized)
  const pathStateName = pathStateNameRaw.charAt(0).toUpperCase() + pathStateNameRaw.slice(1).toLowerCase();

  const { data: citiesData, isLoading: isCitiesLoading, error: citiesError } = useQuery({
    queryKey: ['cities'],
    queryFn: cityApi.getCities,
    staleTime: 5 * 60 * 1000,
  });

  const { data: statesData, isLoading: isStatesLoading } = useQuery({
    queryKey: ['states'],
    queryFn: stateApi.getStates,
    staleTime: 5 * 60 * 1000,
  });

  const { data: directoryData, isLoading: isDirectoryLoading } = useQuery({
    queryKey: ['service-area-directory', pathStateName, dirStatus, dirPostal, dirSearch],
    queryFn: () =>
      cityApi.getServiceAreaDirectory({
        state: pathStateName,
        status: dirStatus || undefined,
        postalCode: dirPostal.trim() || undefined,
        search: dirSearch.trim() || undefined,
      }),
    enabled: viewMode === 'directory',
  });

  const cities = citiesData?.cities ?? citiesData?.data ?? citiesData ?? [];
  const states = statesData?.states ?? statesData?.data ?? statesData ?? [];

  // Find if the current state in path is operational and check its enabled/disabled status
  const currentStateObj = (Array.isArray(states) ? states : []).find(
    (s: any) => s.name.toLowerCase() === pathStateName.toLowerCase()
  );
  
  const isStateEnabled = currentStateObj ? Boolean(currentStateObj.isActive) : false;

  const createForm = useForm({ 
    defaultValues: { 
      name: '', 
      state: pathStateName, 
      isActive: false 
    } 
  });

  React.useEffect(() => {
    createForm.setValue('state', pathStateName);
  }, [pathStateName, createForm]);

  const createMutation = useMutation({
    mutationFn: (v: any) => cityApi.createCity(v),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      showToast('District added (defaults to disabled).', 'success');
      createForm.reset({ name: '', state: pathStateName, isActive: false });
      setShowForm(false);
    },
    onError: (e: any) => showToast(e.message, 'error'),
  });

  const toggleMutation = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => cityApi.updateCity(id, { isActive }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      showToast('District status updated.', 'success');
    },
    onError: (e: any) => showToast(e.message, 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => cityApi.deleteCity(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['cities'] });
      showToast('District removed.', 'info');
    },
    onError: (e: any) => showToast(e.message, 'error'),
  });

  // Handle dropdown state selection change
  const handleStateChange = (newSelectedState: string) => {
    router.push(`/${newSelectedState.toLowerCase()}/districts`);
  };

  // Filter cities by active pathStateName and optional search query
  const stateCities = (Array.isArray(cities) ? cities : []).filter((city: any) => {
    const matchesState = city.state?.toLowerCase() === pathStateName.toLowerCase();
    if (!matchesState) return false;
    if (!districtSearch.trim()) return true;
    const q = districtSearch.trim().toLowerCase();
    return (
      city.name?.toLowerCase().includes(q) ||
      city.displayName?.toLowerCase().includes(q) ||
      String(city.state || '').toLowerCase().includes(q)
    );
  });

  const activeCount = stateCities.filter(c => c.isActive).length;
  const inactiveCount = stateCities.length - activeCount;
  const totalTownsAcrossState = stateCities.reduce((sum: number, c: any) => sum + (c.townsCount || 0), 0);
  const totalEnabledLocalities = stateCities.reduce((sum: number, c: any) => sum + (c.activeLocalitiesCount || 0), 0);
  const totalDisabledLocalities = stateCities.reduce((sum: number, c: any) => sum + (c.disabledLocalitiesCount || 0), 0);
  const totalPostalCodes = stateCities.reduce((sum: number, c: any) => sum + (c.postalCodesCount || 0), 0);

  return (
    <div className="space-y-6 animate-fade-up">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-white/95">{pathStateName} Districts</h1>
            <Badge variant={isStateEnabled ? 'success' : 'secondary'} className="text-[8px] py-0.5 px-2">
              State: {isStateEnabled ? 'Enabled' : 'Disabled'}
            </Badge>
          </div>
          <p className="text-xs text-white/45 mt-1">Manage delivery coverage regions for {pathStateName}</p>
        </div>
        <div className="flex gap-2.5">
          {/* State Navigation Dropdown */}
          <div className="flex items-center gap-2 bg-white/[0.02] border border-white/10 rounded-xl px-3 py-1.5">
            <Filter className="h-3.5 w-3.5 text-white/40" />
            <select
              value={pathStateName}
              onChange={(e) => handleStateChange(e.target.value)}
              className="bg-transparent text-xs font-bold text-white/80 border-none outline-none focus:ring-0 cursor-pointer"
            >
              {(Array.isArray(states) ? states : []).map((state: any) => (
                <option key={state.id} value={state.name} className="bg-[#0f0f18] text-white">
                  {state.name}
                </option>
              ))}
              {(!states || states.length === 0) && (
                <option value="Karnataka" className="bg-[#0f0f18] text-white">Karnataka</option>
              )}
            </select>
          </div>

          <Button 
            size="sm" 
            disabled={!isStateEnabled}
            onClick={() => setShowForm(!showForm)}
          >
            <Plus className="mr-2 h-3.5 w-3.5" /> Add District
          </Button>
        </div>
      </div>

      {/* View Mode Switcher: Districts | Service Area Directory | Coverage Diagnostics */}
      <div className="flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
        <button
          type="button"
          onClick={() => setViewMode('districts')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
            viewMode === 'districts' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30' : 'text-white/50 hover:text-white bg-white/[0.02] border border-white/5'
          }`}
        >
          <MapPin className="h-3.5 w-3.5" /> Districts ({stateCities.length})
        </button>
        <button
          type="button"
          onClick={() => setViewMode('hierarchy')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
            viewMode === 'hierarchy' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30' : 'text-white/50 hover:text-white bg-white/[0.02] border border-white/5'
          }`}
        >
          <Sliders className="h-3.5 w-3.5" /> Region Hierarchy & Publish
        </button>
        <button
          type="button"
          onClick={() => setViewMode('directory')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
            viewMode === 'directory' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30' : 'text-white/50 hover:text-white bg-white/[0.02] border border-white/5'
          }`}
        >
          <List className="h-3.5 w-3.5" /> Service Area Directory
        </button>
        <button
          type="button"
          onClick={() => setViewMode('diagnostics')}
          className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
            viewMode === 'diagnostics' ? 'bg-purple-500/20 text-purple-200 border border-purple-500/30' : 'text-white/50 hover:text-white bg-white/[0.02] border border-white/5'
          }`}
        >
          <Compass className="h-3.5 w-3.5" /> Coverage Diagnostics
        </button>
      </div>

      {viewMode === 'hierarchy' ? (
        <RegionHierarchyDashboard onSelectDistrict={(districtId) => setSelectedDistrictId(districtId)} />
      ) : viewMode === 'diagnostics' ? (
        <CoverageDiagnosticsTool defaultState={pathStateName} />
      ) : viewMode === 'directory' ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <Input
              value={dirSearch}
              onChange={(e) => setDirSearch(e.target.value)}
              placeholder="Search district, town, locality, area..."
              className="text-xs"
            />
            <Input
              value={dirPostal}
              onChange={(e) => setDirPostal(e.target.value)}
              placeholder="Filter by PIN code (e.g. 570023)"
              className="text-xs"
            />
            <select
              value={dirStatus}
              onChange={(e) => setDirStatus(e.target.value)}
              className="bg-[#14141f] border border-white/10 rounded-xl px-3 py-2 text-xs text-white outline-none"
            >
              <option value="">All Statuses (Enabled, Disabled, Unconfigured)</option>
              <option value="ENABLED">Enabled</option>
              <option value="DISABLED">Disabled</option>
              <option value="UNCONFIGURED">Unconfigured Locations</option>
            </select>
          </div>
          {isDirectoryLoading ? (
            <Skeleton className="h-40" />
          ) : (directoryData?.items || []).length === 0 ? (
            <div className="text-center py-12 border border-dashed border-white/10 rounded-2xl text-xs text-white/40">
              No matching service areas or unconfigured requests found in {pathStateName}.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {(directoryData?.items || []).map((item: any) => (
                <Card key={`${item.type}-${item.id}`} className="border border-white/10 bg-white/[0.01]">
                  <CardContent className="p-4 flex items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">{item.name}</span>
                        <Badge
                          variant={item.status === 'ENABLED' ? 'success' : item.status === 'UNCONFIGURED' ? 'destructive' : 'secondary'}
                          className="text-[9px]"
                        >
                          {item.status}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-white/60">
                        {[item.localityName, item.townName, item.districtName, item.state].filter(Boolean).join(' • ')}
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {(item.postalCodes || []).map((pin: string) => (
                          <span key={pin} className="px-1.5 py-0.5 rounded bg-white/5 font-mono text-[9px] text-white/70">
                            {pin}
                          </span>
                        ))}
                        {item.geometryType && item.geometryType !== 'NONE' && (
                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-300 text-[9px]">
                            {item.geometryType}
                          </span>
                        )}
                      </div>
                    </div>
                    {item.districtId && (
                      <Button size="sm" variant="outline" className="text-[10px] shrink-0" onClick={() => setSelectedDistrictId(item.districtId)}>
                        Inspect
                      </Button>
                    )}
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {viewMode === 'districts' && (<>

      {/* Warning banner if State is disabled */}
      {!isStateEnabled && (
        <div className="p-4 rounded-2xl border border-amber-500/20 bg-amber-500/10 text-amber-300 text-xs font-semibold flex items-start gap-3 animate-in fade-in duration-200">
          <AlertCircle className="h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-1">
            <p className="font-extrabold text-white">State Operational Coverage Inactive</p>
            <p className="text-white/70">"{pathStateName}" state operational coverage is currently disabled. Enable the state under the <a href="/states" className="underline font-bold text-white hover:text-white/80">States Panel</a> to activate delivery verification and manage coverage districts.</p>
          </div>
        </div>
      )}

      {showForm && isStateEnabled && (
        <Card className="border border-white/10 bg-white/[0.02] backdrop-blur-md">
          <CardContent className="pt-4">
            <form onSubmit={createForm.handleSubmit((v) => createMutation.mutate(v))} className="flex flex-col sm:flex-row gap-3 items-end">
              <div className="space-y-1.5 flex-1 w-full font-sans">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">District / City Name</label>
                <Input placeholder="e.g. Mysuru" required {...createForm.register('name', { required: true })} />
              </div>
              <div className="space-y-1.5 flex-1 w-full font-sans">
                <label className="text-[10px] font-bold text-white/40 uppercase tracking-wider block">Parent State</label>
                <Input disabled value={pathStateName} className="opacity-60 cursor-not-allowed" />
              </div>
              <Button type="submit" className="w-full sm:w-auto" isLoading={createMutation.isPending}>Add District</Button>
            </form>
          </CardContent>
        </Card>
      )}

      {isCitiesLoading || isStatesLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {Array.from({ length: 6 }).map((_, i) => <Skeleton key={i} className="h-28" />)}
        </div>
      ) : citiesError ? (
        <div className="p-6 rounded-2xl border border-rose-500/20 bg-rose-500/10 text-rose-300 text-xs font-semibold flex items-center justify-between">
          <span>Failed to load districts: {(citiesError as any)?.message || 'Permission denied or network error.'}</span>
          <Button size="sm" variant="ghost" onClick={() => queryClient.invalidateQueries({ queryKey: ['cities'] })}>Retry</Button>
        </div>
      ) : !isStateEnabled ? (
        // Blur state when disabled
        <div className="relative rounded-2xl overflow-hidden border border-white/5 p-6 bg-white/[0.01] flex flex-col items-center justify-center py-20">
          <div className="absolute inset-0 bg-[#0a0a0f]/40 backdrop-blur-[2px] z-10" />
          <div className="relative z-20 text-center space-y-3.5 max-w-sm">
            <MapPin className="h-10 w-10 text-white/20 mx-auto" />
            <h3 className="text-sm font-extrabold text-white/80">Operational Districts Locked</h3>
            <p className="text-xs text-white/40 leading-relaxed">Please enable operational coverage for the state of **{pathStateName}** to manage, toggle, or view its delivery districts.</p>
            <Button size="sm" className="mt-2" onClick={() => router.push('/states')}>Go to States Page</Button>
          </div>
        </div>
      ) : stateCities.length === 0 ? (
        <div className="text-center py-16 border border-dashed border-white/10 rounded-2xl bg-white/[0.01]">
          <MapPin className="h-10 w-10 text-white/15 mx-auto mb-3" />
          <h3 className="text-sm font-bold text-white/70">No districts operational in {pathStateName}</h3>
          <p className="text-xs text-white/40 mt-1">Click "Add District" to begin mapping delivery coverage for this state.</p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Summary counters & search */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/5 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold text-white/40 uppercase tracking-wider">{pathStateName} Coverage Summary:</span>
              <Badge variant="success" className="text-[8px] px-1.5 py-0.5">
                {activeCount} Active Districts
              </Badge>
              {inactiveCount > 0 && (
                <Badge variant="secondary" className="text-[8px] px-1.5 py-0.5">
                  {inactiveCount} Inactive Districts
                </Badge>
              )}
              <Badge variant="outline" className="text-[8px] px-1.5 py-0.5">
                {totalTownsAcrossState} Towns • {totalEnabledLocalities} Enabled / {totalDisabledLocalities} Disabled Localities • {totalPostalCodes} PINs
              </Badge>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-white/30" />
              <input
                type="text"
                placeholder="Search districts..."
                value={districtSearch}
                onChange={(e) => setDistrictSearch(e.target.value)}
                className="w-full bg-white/[0.03] border border-white/10 rounded-lg pl-8 pr-3 py-1 text-xs text-white placeholder-white/30 outline-none"
              />
            </div>
          </div>

          {/* Grid of Regions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {stateCities.map((city: any) => (
              <Card
                key={city.id}
                onClick={() => setSelectedDistrictId(city.id)}
                className={`border glass-hover transition-all cursor-pointer group hover:border-purple-500/40 ${
                  city.isActive ? 'border-white/8 bg-white/[0.01]' : 'border-white/3 opacity-70 bg-transparent'
                }`}
              >
                <CardContent className="p-5">
                  <div className="flex items-start justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-10 w-10 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center group-hover:border-purple-500/30 group-hover:bg-purple-500/10 transition-colors">
                        <MapPin className="h-5 w-5 text-white/40 group-hover:text-purple-400 transition-colors" />
                      </div>
                      <div>
                        <p className="text-sm font-bold text-white/95 group-hover:text-purple-300 transition-colors">
                          {city.displayName || city.name}
                        </p>
                        <p className="text-[10px] text-white/40 mt-0.5">{city.state || pathStateName}</p>
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Badge variant={city.isActive && isStateEnabled ? 'success' : city.isActive ? 'warning' : 'secondary'} className="text-[9px] font-bold">
                        {city.isActive && isStateEnabled ? 'Enabled' : city.isActive ? 'Blocked by State' : 'Disabled'}
                      </Badge>
                    </div>
                  </div>

                  {/* Hierarchical Locality & PIN Coverage Summary */}
                  <div className="grid grid-cols-3 gap-2 mt-3 pt-3 border-t border-white/5 text-[10px]">
                    <div>
                      <span className="text-white/35 block">Towns</span>
                      <span className="font-bold text-white/85">
                        {city.activeTownsCount ?? 0}/{city.townsCount ?? 0}
                      </span>
                    </div>
                    <div>
                      <span className="text-white/35 block">Localities</span>
                      <span className="font-bold text-emerald-400">{city.activeLocalitiesCount ?? 0}</span>
                      <span className="text-white/40"> / </span>
                      <span className="font-bold text-white/60">{city.localitiesCount ?? 0}</span>
                    </div>
                    <div>
                      <span className="text-white/35 block">PIN Codes</span>
                      <span className="font-bold text-purple-300">{city.postalCodesCount ?? 0}</span>
                    </div>
                  </div>

                  <div className="flex gap-2 mt-4" onClick={(e) => e.stopPropagation()}>
                    <Button
                      size="sm"
                      variant="outline"
                      className="text-[10px] font-bold h-8 flex-1"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedDistrictId(city.id);
                      }}
                    >
                      <Sliders className="mr-1 h-3 w-3" /> Manage
                    </Button>
                    <Button
                      size="sm"
                      variant={city.isActive ? 'outline' : 'default'}
                      className="text-[10px] font-bold h-8 px-3"
                      isLoading={toggleMutation.isPending && (toggleMutation.variables as any)?.id === city.id}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (city.isActive) {
                          if (window.confirm(`Are you sure you want to disable district "${city.name}"? This will make this district unavailable for browsing and ordering.`)) {
                            toggleMutation.mutate({ id: city.id, isActive: false });
                          }
                        } else {
                          toggleMutation.mutate({ id: city.id, isActive: true });
                        }
                      }}
                    >
                      {city.isActive ? 'Disable' : 'Enable'}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="h-8 w-8 p-0 text-red-400 hover:bg-red-500/10 shrink-0"
                      isLoading={deleteMutation.isPending}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (window.confirm(`Are you sure you want to delete district "${city.name}"?`)) {
                          deleteMutation.mutate(city.id);
                        }
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <DistrictDetailModal
            districtId={selectedDistrictId}
            isOpen={!!selectedDistrictId}
            onClose={() => setSelectedDistrictId(null)}
          />
        </div>
      )}
      </>)}
    </div>
  );
}

export function CitiesPage() {
  return (
    <Suspense fallback={<div className="text-center py-12 text-xs text-white/40">Loading districts coverage...</div>}>
      <CitiesForm />
    </Suspense>
  );
}
