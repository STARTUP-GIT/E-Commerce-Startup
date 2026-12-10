'use client';

import { useQuery } from '@tanstack/react-query';
import { rolesApi } from '@/lib/api/rolesApi';
import { useAuth } from '@/features/auth/hooks/useAuth';
import axiosInstance from '@/lib/axios/axiosInstance';

function matchesPermissionFrontend(granted: string[], required: string): boolean {
  if (granted.includes('*')) return true;
  if (granted.includes(required)) return true;

  const group = required.split('.')[0];
  if (granted.includes(`${group}.*`)) return true;

  // Symmetrical aliases matching backend permissionService.ts
  if (
    (required === 'locations.districts.view' || required === 'catalog.view') &&
    (granted.includes('catalog.view') ||
      granted.includes('locations.districts.view') ||
      granted.includes('catalog.*') ||
      granted.includes('locations.*'))
  ) {
    return true;
  }
  if (
    (required === 'locations.districts.manage' || required === 'catalog.manage') &&
    (granted.includes('catalog.manage') ||
      granted.includes('locations.districts.manage') ||
      granted.includes('catalog.*') ||
      granted.includes('locations.*'))
  ) {
    return true;
  }
  return false;
}

export function usePermissions() {
  const { admin } = useAuth();

  const { data, isLoading, isError } = useQuery({
    queryKey: ['my-permissions'],
    queryFn: async () => rolesApi.getMyPermissions(),
    staleTime: 60_000,
    retry: false,
  });

  const permissions = data?.permissions ?? [];
  const isSuperAdmin = data?.isSuperAdmin ?? admin?.isSuperAdmin ?? false;

  const can = (key: string): boolean => {
    if (isSuperAdmin) return true;
    if (isLoading) return Boolean(admin?.isSuperAdmin);
    if (isError) return Boolean(admin?.isSuperAdmin);
    return matchesPermissionFrontend(permissions, key);
  };

  return {
    permissions,
    roleName: data?.roleName ?? admin?.role ?? null,
    roleId: data?.roleId ?? null,
    isSuperAdmin,
    can,
    canAny: (...keys: string[]) => keys.some((key) => can(key)),
    isLoading,
  };
}

export interface RegionScopeAccess {
  adminId: string;
  roleName: string;
  isSuperAdmin: boolean;
  isGlobal: boolean;
  isReadOnly: boolean;
  canReadGlobal: boolean;
  canWriteGlobal: boolean;
  canPublishGlobal: boolean;
  canManagePermissionsGlobal: boolean;
  scopes: Array<{
    id: string;
    scopeLevel: 'GLOBAL' | 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    regionRole: string;
    stateId: string | null;
    stateName: string | null;
    districtId: string | null;
    townId: string | null;
    localityId: string | null;
    serviceAreaId: string | null;
    canRead: boolean;
    canWrite: boolean;
    canPublish: boolean;
    canManagePermissions: boolean;
    isActive: boolean;
  }>;
}

export function useRegionPermissions() {
  const { admin } = useAuth();
  const { data, isLoading } = useQuery<RegionScopeAccess>({
    queryKey: ['my-region-permissions'],
    queryFn: async () => {
      const res = await axiosInstance.get('/api/admin/geography/permissions/me');
      return res.data;
    },
    enabled: Boolean(admin),
    staleTime: 30_000,
    retry: false,
  });

  const canWriteInScope = Boolean(
    data?.isSuperAdmin ||
      (!data?.isReadOnly && (data?.canWriteGlobal || data?.scopes?.some((s) => s.isActive && s.canWrite)))
  );
  const canPublishInScope = Boolean(
    data?.isSuperAdmin ||
      (!data?.isReadOnly && (data?.canPublishGlobal || data?.scopes?.some((s) => s.isActive && (s.canPublish || s.canWrite))))
  );
  const canManageRegionPermissions = Boolean(
    data?.isSuperAdmin ||
      (!data?.isReadOnly && (data?.canManagePermissionsGlobal || data?.scopes?.some((s) => s.isActive && s.canManagePermissions)))
  );

  return {
    regionAccess: data ?? null,
    isLoading,
    isReadOnly: Boolean(data?.isReadOnly && !data?.isSuperAdmin),
    canWriteInScope,
    canPublishInScope,
    canManageRegionPermissions,
  };
}
