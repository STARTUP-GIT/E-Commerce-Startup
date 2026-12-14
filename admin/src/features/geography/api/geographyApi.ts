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

  // District-Wise Bifurcation Summary & Global Hierarchy Search
  getDistrictsSummary: async (params?: {
    state?: string;
    search?: string;
    coverage?: string;
    status?: string;
    sortBy?: string;
    sortDir?: 'asc' | 'desc';
    page?: number;
    limit?: number;
  }) => {
    const res = await axiosInstance.get('/api/admin/geography/districts-summary', { params });
    return res.data;
  },
  listSubdivisions: async (params?: { state?: string; districtId?: string; search?: string }) => {
    const res = await axiosInstance.get('/api/admin/geography/subdivisions', { params });
    return res.data;
  },
  getEntityDetail: async (
    entityType: 'subdivision' | 'city' | 'locality' | 'service-area' | 'polygon',
    entityId: string
  ) => {
    const res = await axiosInstance.get(
      `/api/admin/geography/entity/${entityType}/${encodeURIComponent(entityId)}`
    );
    return res.data;
  },
  getMapContext: async (
    params: {
      state?: string;
      districtId?: string;
      subdivisionId?: string;
      townId?: string;
      localityId?: string;
      serviceAreaId?: string;
    },
    signal?: AbortSignal
  ) => {
    const res = await axiosInstance.get('/api/admin/geography/map-context', {
      params,
      signal,
    });
    return res.data;
  },
  globalSearch: async (q: string, state = 'ALL', limit = 25) => {
    const res = await axiosInstance.get('/api/admin/geography/search', {
      params: { q, state, limit },
    });
    return res.data;
  },

  // India-Wide Master-Data Import Workflow
  getImportSources: async () => {
    const res = await axiosInstance.get('/api/admin/geography/import/sources');
    return res.data;
  },
  previewMasterImport: async (stateName = 'ALL') => {
    const res = await axiosInstance.post('/api/admin/geography/import/preview', { stateName });
    return res.data;
  },
  commitMasterImport: async (payload?: { stateName?: string; resolveParentMismatches?: boolean }) => {
    const res = await axiosInstance.post('/api/admin/geography/import/commit', {
      stateName: payload?.stateName || 'ALL',
      resolveParentMismatches: Boolean(payload?.resolveParentMismatches),
    });
    return res.data;
  },
  listImportBatches: async (limit = 20) => {
    const res = await axiosInstance.get('/api/admin/geography/import/batches', { params: { limit } });
    return res.data;
  },
  getImportBatch: async (batchId: string) => {
    const res = await axiosInstance.get(`/api/admin/geography/import/batches/${batchId}`);
    return res.data;
  },
};
