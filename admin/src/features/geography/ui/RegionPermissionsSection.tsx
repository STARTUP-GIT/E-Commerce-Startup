'use client';

import React, { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { geographyApi } from '../api/geographyApi';
import { stateApi } from '../../states/api/stateApi';
import { cityApi } from '../../cities/api/cityApi';
import { Card, CardContent, CardHeader, CardTitle } from '@/shared/components/Card';
import { Badge } from '@/shared/components/Badge';
import { Button } from '@/shared/components/Button';
import { Input } from '@/shared/components/Input';
import { Skeleton } from '@/shared/components/Skeleton';
import { useUIStore } from '@/lib/store/uiStore';
import { useConfirmStore } from '@/lib/store/confirmStore';
import { useRegionPermissions } from '@/lib/hooks/usePermissions';
import { Plus, Shield, Trash2 } from 'lucide-react';

const REGION_ROLES = [
  { value: 'STATE_ADMIN', label: 'State Administrator' },
  { value: 'DISTRICT_ADMIN', label: 'District Administrator' },
  { value: 'TOWN_ADMIN', label: 'Town Administrator' },
  { value: 'LOCALITY_MANAGER', label: 'Locality Manager' },
  { value: 'GEOGRAPHY_AUDITOR', label: 'Read-only Geography Auditor' },
  { value: 'SUPER_ADMIN', label: 'Super Admin (Global)' },
];

export function RegionPermissionsSection() {
  const qc = useQueryClient();
  const { showToast } = useUIStore();
  const { showConfirm } = useConfirmStore();
  const { regionAccess, canManageRegionPermissions } = useRegionPermissions();

  const [showAssign, setShowAssign] = useState(false);
  const [adminId, setAdminId] = useState('');
  const [scopeLevel, setScopeLevel] = useState<'GLOBAL' | 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA'>('DISTRICT');
  const [regionRole, setRegionRole] = useState('DISTRICT_ADMIN');
  const [stateName, setStateName] = useState('');
  const [districtId, setDistrictId] = useState('');
  const [townId, setTownId] = useState('');
  const [localityId, setLocalityId] = useState('');
  const [serviceAreaId, setServiceAreaId] = useState('');
  const [canWrite, setCanWrite] = useState(true);
  const [canPublish, setCanPublish] = useState(true);
  const [canManagePerms, setCanManagePerms] = useState(false);
  const [reason, setReason] = useState('');

  const { data: permsData, isLoading } = useQuery({
    queryKey: ['geography-region-permissions'],
    queryFn: geographyApi.listRegionPermissions,
  });

  const { data: adminsData } = useQuery({
    queryKey: ['geography-assignable-admins'],
    queryFn: geographyApi.listAssignableAdmins,
  });

  const { data: statesData } = useQuery({ queryKey: ['states'], queryFn: stateApi.getStates });
  const { data: citiesData } = useQuery({ queryKey: ['cities'], queryFn: cityApi.getCities });
  const { data: districtDetails } = useQuery({
    queryKey: ['district-details', districtId],
    queryFn: () => cityApi.getDistrictDetails(districtId),
    enabled: Boolean(districtId),
  });

  const assignments: any[] = permsData?.assignments ?? [];
  const admins: any[] = adminsData?.admins ?? [];
  const states: any[] = statesData?.states ?? [];
  const districts: any[] = citiesData?.cities ?? [];
  const towns: any[] = districtDetails?.district?.cityTowns ?? [];
  const localities: any[] = districtDetails?.district?.localities ?? [];
  const areas: any[] = districtDetails?.district?.serviceAreas ?? [];

  const assignMutation = useMutation({
    mutationFn: () =>
      geographyApi.assignRegionPermission({
        adminId,
        scopeLevel,
        regionRole,
        stateName: stateName || undefined,
        districtId: scopeLevel !== 'GLOBAL' && scopeLevel !== 'STATE' ? districtId || undefined : undefined,
        townId: scopeLevel === 'TOWN' || scopeLevel === 'LOCALITY' || scopeLevel === 'SERVICE_AREA' ? townId || undefined : undefined,
        localityId: scopeLevel === 'LOCALITY' || scopeLevel === 'SERVICE_AREA' ? localityId || undefined : undefined,
        serviceAreaId: scopeLevel === 'SERVICE_AREA' ? serviceAreaId || undefined : undefined,
        canRead: true,
        canWrite: regionRole === 'GEOGRAPHY_AUDITOR' ? false : canWrite,
        canPublish: regionRole === 'GEOGRAPHY_AUDITOR' ? false : canPublish,
        canManagePermissions: regionRole === 'GEOGRAPHY_AUDITOR' ? false : canManagePerms,
        reason: reason.trim() || undefined,
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['geography-region-permissions'] });
      qc.invalidateQueries({ queryKey: ['my-region-permissions'] });
      setShowAssign(false);
      setReason('');
      showToast('Region permission assigned and logged.', 'success');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => geographyApi.revokeRegionPermission(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['geography-region-permissions'] });
      qc.invalidateQueries({ queryKey: ['my-region-permissions'] });
      showToast('Region permission revoked.', 'info');
    },
    onError: (e: any) => showToast(e?.response?.data?.message || e.message, 'error'),
  });

  return (
    <div className="space-y-4 min-w-0">
      <Card className="border-white/10 bg-white/[0.02]">
        <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Shield className="h-4 w-4 text-purple-400" />
              <h2 className="text-sm font-bold text-white">Region-Wise Administrator Permissions</h2>
              <Badge variant="outline" className="text-[10px]">
                Your Scope: {regionAccess?.isSuperAdmin ? 'SUPER ADMIN (GLOBAL)' : regionAccess?.isGlobal ? `${regionAccess.roleName} (GLOBAL)` : `${regionAccess?.scopes?.length || 0} Scoped Region(s)`}
              </Badge>
            </div>
            <p className="text-xs text-white/50">
              Server-enforced geographic RBAC. District, town, and locality admins cannot access sibling regions or escalate privileges.
            </p>
          </div>
          {canManageRegionPermissions && (
            <Button size="sm" onClick={() => setShowAssign((v) => !v)}>
              <Plus className="h-3.5 w-3.5 mr-1" /> Assign Region Scope
            </Button>
          )}
        </CardContent>
      </Card>

      {showAssign && canManageRegionPermissions && (
        <Card className="border-purple-500/30 bg-purple-500/5">
          <CardHeader className="pb-2">
            <CardTitle className="text-xs font-bold uppercase text-white/80">New Region Scope Assignment</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs items-end">
            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">Administrator</label>
              <select
                value={adminId}
                onChange={(e) => setAdminId(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="">Select admin...</option>
                {admins.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.email} ({a.adminRole?.name || a.role})
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">Region Role</label>
              <select
                value={regionRole}
                onChange={(e) => {
                  const nextRole = e.target.value;
                  setRegionRole(nextRole);
                  if (nextRole === 'SUPER_ADMIN') setScopeLevel('GLOBAL');
                  else if (nextRole === 'STATE_ADMIN') setScopeLevel('STATE');
                  else if (nextRole === 'DISTRICT_ADMIN') setScopeLevel('DISTRICT');
                  else if (nextRole === 'TOWN_ADMIN') setScopeLevel('TOWN');
                  else if (nextRole === 'LOCALITY_MANAGER') setScopeLevel('LOCALITY');
                }}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                {REGION_ROLES.map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] text-white/50 uppercase block">Scope Level</label>
              <select
                value={scopeLevel}
                onChange={(e) => setScopeLevel(e.target.value as any)}
                className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
              >
                <option value="GLOBAL">GLOBAL</option>
                <option value="STATE">STATE</option>
                <option value="DISTRICT">DISTRICT</option>
                <option value="TOWN">TOWN</option>
                <option value="LOCALITY">LOCALITY</option>
                <option value="SERVICE_AREA">SERVICE_AREA</option>
              </select>
            </div>

            {scopeLevel !== 'GLOBAL' && (
              <div className="space-y-1">
                <label className="text-[10px] text-white/50 uppercase block">State</label>
                <select
                  value={stateName}
                  onChange={(e) => setStateName(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">Select state...</option>
                  {states.map((s) => (
                    <option key={s.id} value={s.name}>{s.name}</option>
                  ))}
                </select>
              </div>
            )}

            {['DISTRICT', 'TOWN', 'LOCALITY', 'SERVICE_AREA'].includes(scopeLevel) && (
              <div className="space-y-1">
                <label className="text-[10px] text-white/50 uppercase block">District</label>
                <select
                  value={districtId}
                  onChange={(e) => {
                    setDistrictId(e.target.value);
                    setTownId('');
                    setLocalityId('');
                    setServiceAreaId('');
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">Select district...</option>
                  {districts.map((d) => (
                    <option key={d.id} value={d.id}>{d.displayName || d.name} ({d.state})</option>
                  ))}
                </select>
              </div>
            )}

            {['TOWN', 'LOCALITY', 'SERVICE_AREA'].includes(scopeLevel) && (
              <div className="space-y-1">
                <label className="text-[10px] text-white/50 uppercase block">Town / City</label>
                <select
                  value={townId}
                  onChange={(e) => setTownId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">Select town...</option>
                  {towns.map((t) => (
                    <option key={t.id} value={t.id}>{t.displayName || t.name}</option>
                  ))}
                </select>
              </div>
            )}

            {['LOCALITY', 'SERVICE_AREA'].includes(scopeLevel) && (
              <div className="space-y-1">
                <label className="text-[10px] text-white/50 uppercase block">Locality</label>
                <select
                  value={localityId}
                  onChange={(e) => setLocalityId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">Select locality...</option>
                  {localities.map((l) => (
                    <option key={l.id} value={l.id}>{l.displayName || l.name}</option>
                  ))}
                </select>
              </div>
            )}

            {scopeLevel === 'SERVICE_AREA' && (
              <div className="space-y-1">
                <label className="text-[10px] text-white/50 uppercase block">Service Area</label>
                <select
                  value={serviceAreaId}
                  onChange={(e) => setServiceAreaId(e.target.value)}
                  className="w-full h-10 px-3 rounded-xl bg-[#11111a] border border-white/10 text-xs text-white outline-none"
                >
                  <option value="">Select service area...</option>
                  {areas.map((a) => (
                    <option key={a.id} value={a.id}>{a.name}</option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1 sm:col-span-2">
              <label className="text-[10px] text-white/50 uppercase block">Assignment Reason</label>
              <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Regional operations lead for Mysuru" />
            </div>

            {regionRole !== 'GEOGRAPHY_AUDITOR' && (
              <div className="flex flex-wrap gap-3 sm:col-span-2">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={canWrite} onChange={(e) => setCanWrite(e.target.checked)} />
                  <span>Allow Edits</span>
                </label>
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input type="checkbox" checked={canPublish} onChange={(e) => setCanPublish(e.target.checked)} />
                  <span>Allow Publish</span>
                </label>
                {regionAccess?.isSuperAdmin && (
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input type="checkbox" checked={canManagePerms} onChange={(e) => setCanManagePerms(e.target.checked)} />
                    <span>Can Delegate Child Permissions</span>
                  </label>
                )}
              </div>
            )}

            <div className="flex gap-2">
              <Button size="sm" variant="ghost" onClick={() => setShowAssign(false)}>Cancel</Button>
              <Button size="sm" isLoading={assignMutation.isPending} disabled={!adminId} onClick={() => assignMutation.mutate()}>
                Grant Access
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {isLoading ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : assignments.length === 0 ? (
        <Card className="border-white/10 bg-white/[0.02]">
          <CardContent className="p-8 text-center text-xs text-white/45">
            No explicit region-scoped permission assignments configured yet.
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {assignments.map((sc: any) => (
            <Card key={sc.id} className="border-white/10 bg-white/[0.02]">
              <CardContent className="p-4 flex items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <p className="text-xs font-bold text-white truncate">
                    {sc.admin?.firstName} {sc.admin?.lastName} ({sc.admin?.email})
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="outline" className="text-[9px]">{sc.regionRole}</Badge>
                    <Badge variant="secondary" className="text-[9px]">{sc.scopeLevel}</Badge>
                    {sc.stateName && <Badge variant="outline" className="text-[9px]">{sc.stateName}</Badge>}
                    <Badge variant={sc.canWrite ? 'success' : 'secondary'} className="text-[9px]">
                      {sc.canWrite ? 'READ / WRITE' : 'READ-ONLY'}
                    </Badge>
                  </div>
                  {sc.reason && <p className="text-[11px] text-white/50">{sc.reason}</p>}
                </div>
                {canManageRegionPermissions && (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      showConfirm({
                        title: `Revoke scope for ${sc.admin?.email}?`,
                        message: 'They will immediately lose access to this region.',
                        confirmText: 'Revoke',
                        onConfirm: () => {
                          revokeMutation.mutate(sc.id);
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
