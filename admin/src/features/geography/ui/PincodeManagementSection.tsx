'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { cityApi } from '../../cities/api/cityApi';
import { stateApi } from '../../states/api/stateApi';
import { Card, CardContent } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { useConfirmStore } from '@/lib/store/confirmStore';
import { usePermissions, useRegionPermissions } from '@/lib/hooks/usePermissions';
import { invalidateGeographyQueries } from './geographyHelpers';
import { AlertTriangle, Plus, Search, Trash2 } from 'lucide-react';

export function PincodeManagementSection() {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { showConfirm } = useConfirmStore();
  const { canAny } = usePermissions();
  const { canWriteInScope, isReadOnly } = useRegionPermissions();
  const canEdit = canWriteInScope && !isReadOnly && canAny('locations.pincodes.manage', 'locations.districts.manage', 'catalog.manage');

  const [search, setSearch] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [code, setCode] = useState('');
  const [stateName, setStateName] = useState('Karnataka');
  const [districtId, setDistrictId] = useState('');
  const [localityNames, setLocalityNames] = useState('');
  const [serviceableFallback, setServiceableFallback] = useState(false);
  const [notes, setNotes] = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['geography-pincodes', search],
    queryFn: () => geographyApi.listPincodes({ search: search.trim() || undefined }),
  });

  const { data: statesData } = useQuery({ queryKey: ['states'], queryFn: stateApi.getStates });
  const { data: citiesData } = useQuery({ queryKey: ['cities'], queryFn: cityApi.getCities });

  const pincodes: any[] = data?.pincodes ?? [];
  const states: any[] = statesData?.states ?? [];
  const districts: any[] = citiesData?.cities ?? [];

  const saveMutation = useMutation({
    mutationFn: () =>
      geographyApi.upsertPincode({
        code: code.trim(),
        stateName: stateName.trim() || undefined,
        districtId: districtId || null,
        localityNames,
        isActive: true,
        serviceableFallback,
        notes: notes.trim() || undefined,
      }),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      setCode('');
      setLocalityNames('');
      setNotes('');
      setServiceableFallback(false);
      setShowForm(false);
      showToast('PIN code saved.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => geographyApi.deletePincode(id),
    onSuccess: () => {
      invalidateGeographyQueries(qc);
      showToast('PIN code removed.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-amber-500/20 bg-amber-500/5">
        <CardContent className="p-4 flex items-start gap-2.5 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" />
          <span>
            <strong>Polygon-First Policy:</strong> PIN codes are used strictly for address identification and coarse regional organization. PIN codes NEVER override exact polygon boundaries. Unconfigured points only fall back to PIN codes if explicitly enabled in Geography Settings.
          </span>
        </CardContent>
      </Card>

      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-white/35" />
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PIN code or state..."
              className="pl-8 text-xs"
            />
          </div>
          {canEdit && (
            <Button size="sm" onClick={() => setShowForm((v) => !v)}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Add / Update PIN Code
            </Button>
          )}
        </CardContent>
      </Card>

      {showForm && canEdit && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardContent className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs items-end">
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">6-Digit PIN Code</label>
              <Input value={code} onChange={(e) => setCode(e.target.value)} placeholder="570017" maxLength={6} />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">State</label>
              <select
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {states.map((s) => (
                  <option key={s.id} value={s.name}>{s.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">District</label>
              <select
                value={districtId}
                onChange={(e) => setDistrictId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">Optional...</option>
                {districts.map((d) => (
                  <option key={d.id} value={d.id}>{d.displayName || d.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[10px] text-white/50 uppercase block">Reference Localities (comma-separated)</label>
              <Input value={localityNames} onChange={(e) => setLocalityNames(e.target.value)} placeholder="Vijayanagar, Bogadi" />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">Notes</label>
              <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional admin note" />
            </div>
            <label className="flex items-center gap-2 sm:col-span-2 cursor-pointer">
              <input
                type="checkbox"
                checked={serviceableFallback}
                onChange={(e) => setServiceableFallback(e.target.checked)}
              />
              <span>Eligible for explicit PIN fallback (only when global fallback policy is enabled)</span>
            </label>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowForm(false)}>Cancel</Button>
              <Button size="sm" isLoading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>Save PIN</Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : pincodes.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-8 text-center text-xs text-white/45">
            No PIN codes registered in the PIN code table yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {pincodes.map((p: any) => (
            <Card key={p.id} className="border-white/10 bg-white/[0.02]">
              <CardContent className="p-4 flex items-start justify-between gap-2">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-sm font-bold text-white">{p.code}</span>
                    <Badge variant={p.serviceableFallback ? 'warning' : 'secondary'} className="text-[9px]">
                      {p.serviceableFallback ? 'Fallback Eligible' : 'Reference Only'}
                    </Badge>
                  </div>
                  <p className="text-[11px] text-white/60">
                    {[p.districtName, p.stateName].filter(Boolean).join(' • ') || 'Unlinked'}
                  </p>
                  {(p.localityNames || []).length > 0 && (
                    <p className="text-[10px] text-white/45 truncate">{p.localityNames.join(', ')}</p>
                  )}
                </div>
                {canEdit && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      showConfirm({
                        title: `Delete PIN code ${p.code}?`,
                        message: 'Removes this PIN code mapping.',
                        confirmText: 'Delete',
                        onConfirm: () => {
                          deleteMutation.mutate(p.id);
                        },
                      })
                    }
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-400" />
                  </Button>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
