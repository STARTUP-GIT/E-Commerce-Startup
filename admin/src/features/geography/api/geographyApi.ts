import axiosInstance from '@/lib/axios/axiosInstance';

export const geographyApi = {
  getOverview: async () => {
    const res = await axiosInstance.get('/api/admin/geography/overview');
    return res.data;
  },
  getMasterTable: async (params?: {
    search?: string;
    entityType?: string;
    state?: string;
    districtId?: string;
    enabledStatus?: string;
    configuredStatus?: string;
    effectiveServiceability?: string;
    includeEmptyStates?: boolean;
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  }) => {
    const res = await axiosInstance.get('/api/admin/geography/master-table', {
      params: {
        ...params,
        includeEmptyStates: params?.includeEmptyStates ? 'true' : 'false',
      },
    });
    return res.data;
  },
  previewImpact: async (payload: {
    entityType: 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    entityId: string;
    targetIsActive: boolean;
    bulkApplyToChildren?: boolean;
  }) => {
    const res = await axiosInstance.post('/api/admin/geography/preview-impact', payload);
    return res.data;
  },
  validatePolygon: async (payload: {
    districtId?: string;
    serviceAreaId?: string;
    excludeGeomId?: string;
    geoJson?: any;
    polygon?: any;
  }) => {
    const res = await axiosInstance.post('/api/admin/geography/polygons/validate', payload);
    return res.data;
  },

  // PIN Code Management
  listPincodes: async (params?: { search?: string; districtId?: string }) => {
    const res = await axiosInstance.get('/api/admin/geography/pincodes', { params });
    return res.data;
  },
  upsertPincode: async (payload: {
    code: string;
    stateName?: string;
    districtId?: string | null;
    cityTownId?: string | null;
    localityNames?: string[] | string;
    isActive?: boolean;
    serviceableFallback?: boolean;
    notes?: string;
  }) => {
    const res = await axiosInstance.post('/api/admin/geography/pincodes', payload);
    return res.data;
  },
  deletePincode: async (id: string) => {
    const res = await axiosInstance.delete(`/api/admin/geography/pincodes/${id}`);
    return res.data;
  },

  // Audit History
  listAuditLogs: async (params?: {
    entityType?: string;
    action?: string;
    regionScope?: string;
    search?: string;
    limit?: number;
  }) => {
    const res = await axiosInstance.get('/api/admin/geography/audit-logs', { params });
    return res.data;
  },

  // Settings
  getSettings: async () => {
    const res = await axiosInstance.get('/api/admin/geography/settings');
    return res.data;
  },
  updateSettings: async (payload: {
    excellentAccuracyMeters: number;
    acceptableAccuracyMeters: number;
    hardMaxAccuracyMeters: number;
    maxGpsAgeMs: number;
    allowBoundaryPoints: boolean;
    pincodeFallbackEnabled: boolean;
  }) => {
    const res = await axiosInstance.put('/api/admin/geography/settings', payload);
    return res.data;
  },

  // Region Permissions
  getMyRegionPermissions: async () => {
    const res = await axiosInstance.get('/api/admin/geography/permissions/me');
    return res.data;
  },
  listAssignableAdmins: async () => {
    const res = await axiosInstance.get('/api/admin/geography/admins');
    return res.data;
  },
  listRegionPermissions: async () => {
    const res = await axiosInstance.get('/api/admin/geography/permissions');
    return res.data;
  },
  assignRegionPermission: async (payload: {
    adminId: string;
    scopeLevel: 'GLOBAL' | 'STATE' | 'DISTRICT' | 'TOWN' | 'LOCALITY' | 'SERVICE_AREA';
    regionRole: string;
    stateId?: string | null;
    stateName?: string | null;
    districtId?: string | null;
    townId?: string | null;
    localityId?: string | null;
    serviceAreaId?: string | null;
    canRead?: boolean;
    canWrite?: boolean;
    canPublish?: boolean;
    canManagePermissions?: boolean;
    reason?: string;
  }) => {
    const res = await axiosInstance.post('/api/admin/geography/permissions', payload);
    return res.data;
  },
  updateRegionPermission: async (id: string, payload: Record<string, any>) => {
    const res = await axiosInstance.patch(`/api/admin/geography/permissions/${id}`, payload);
    return res.data;
  },
  revokeRegionPermission: async (id: string) => {
    const res = await axiosInstance.delete(`/api/admin/geography/permissions/${id}`);
    return res.data;
  },
};
