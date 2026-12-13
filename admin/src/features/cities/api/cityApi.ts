import axiosInstance from '@/lib/axios/axiosInstance';

export const cityApi = {
  getCities: async () => {
    const response = await axiosInstance.get('/api/admin/cities');
    return response.data;
  },
  createCity: async (payload: { name: string; state?: string; isActive?: boolean }) => {
    const response = await axiosInstance.post('/api/admin/cities', payload);
    return response.data;
  },
  updateCity: async (id: string, payload: { name?: string; state?: string; isActive?: boolean }) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}`, payload);
    return response.data;
  },
  deleteCity: async (id: string) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${id}`);
    return response.data;
  },

  // District Detailed Management
  getDistrictDetails: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/details`);
    return response.data;
  },
  toggleDistrictMaster: async (id: string, payload: { isActive: boolean; bulkEnableAreas?: boolean }) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/master-toggle`, payload);
    return response.data;
  },
  updateGeneralSettings: async (id: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/general-settings`, payload);
    return response.data;
  },
  updateCustomerSettings: async (id: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/customer-settings`, payload);
    return response.data;
  },
  updateSellerSettings: async (id: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/seller-settings`, payload);
    return response.data;
  },
  updateDeliverySettings: async (id: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/delivery-settings`, payload);
    return response.data;
  },
  updateLaunchConfig: async (id: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/launch-config`, payload);
    return response.data;
  },

  // Child Subdivisions / Taluks / Tehsils
  listSubdivisions: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/subdivisions`);
    return response.data;
  },
  createSubdivision: async (id: string, payload: any) => {
    const response = await axiosInstance.post(`/api/admin/cities/${id}/subdivisions`, payload);
    return response.data;
  },
  updateSubdivision: async (id: string, subdivisionId: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/subdivisions/${subdivisionId}`, payload);
    return response.data;
  },
  deleteSubdivision: async (id: string, subdivisionId: string, detachChildren = false) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${id}/subdivisions/${subdivisionId}`, {
      params: { detachChildren },
    });
    return response.data;
  },

  // Child Towns / Cities
  listCityTowns: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/towns`);
    return response.data;
  },
  createCityTown: async (id: string, payload: any) => {
    const response = await axiosInstance.post(`/api/admin/cities/${id}/towns`, payload);
    return response.data;
  },
  updateCityTown: async (id: string, townId: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/towns/${townId}`, payload);
    return response.data;
  },
  deleteCityTown: async (id: string, townId: string) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${id}/towns/${townId}`);
    return response.data;
  },

  // Service Areas
  listServiceAreas: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/service-areas`);
    return response.data;
  },
  createServiceArea: async (id: string, payload: any) => {
    const response = await axiosInstance.post(`/api/admin/cities/${id}/service-areas`, payload);
    return response.data;
  },
  updateServiceArea: async (id: string, areaId: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${id}/service-areas/${areaId}`, payload);
    return response.data;
  },
  deleteServiceArea: async (id: string, areaId: string) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${id}/service-areas/${areaId}`);
    return response.data;
  },

  // District Requests and Audit
  getDistrictRequests: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/requests`);
    return response.data;
  },
  getDistrictAuditLogs: async (id: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${id}/audit-logs`);
    return response.data;
  },

  // Global Location Requests Management
  listLocationRequests: async (params?: any) => {
    const response = await axiosInstance.get('/api/admin/location-requests', { params });
    return response.data;
  },
  updateLocationRequest: async (id: string, payload: any) => {
    const response = await axiosInstance.patch(`/api/admin/location-requests/${id}`, payload);
    return response.data;
  },
  createServiceAreaFromRequest: async (id: string, payload: any) => {
    const response = await axiosInstance.post(`/api/admin/location-requests/${id}/create-service-area`, payload);
    return response.data;
  },
  assignRequestToArea: async (id: string, payload: { serviceAreaId: string; addPostalCode?: boolean; addLocalityAlias?: boolean; boundaries?: any }) => {
    const response = await axiosInstance.post(`/api/admin/location-requests/${id}/assign-area`, payload);
    return response.data;
  },
  dismissDuplicateRequests: async (id: string) => {
    const response = await axiosInstance.post(`/api/admin/location-requests/${id}/dismiss-duplicates`);
    return response.data;
  },
  getLocationRequestsSummary: async () => {
    const response = await axiosInstance.get('/api/admin/location-requests/summary');
    return response.data;
  },

  // Localities (District -> Town -> Locality -> ServiceArea)
  listLocalities: async (districtId: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${districtId}/localities`);
    return response.data;
  },
  createLocality: async (districtId: string, payload: any) => {
    const response = await axiosInstance.post(`/api/admin/cities/${districtId}/localities`, payload);
    return response.data;
  },
  updateLocality: async (districtId: string, localityId: string, payload: any) => {
    const response = await axiosInstance.put(`/api/admin/cities/${districtId}/localities/${localityId}`, payload);
    return response.data;
  },
  deleteLocality: async (districtId: string, localityId: string) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${districtId}/localities/${localityId}`);
    return response.data;
  },

  // Service Area Directory & Coverage Diagnostics
  getServiceAreaDirectory: async (params?: { state?: string; districtId?: string; townId?: string; localityId?: string; postalCode?: string; status?: string; search?: string }) => {
    const response = await axiosInstance.get('/api/admin/cities/service-areas/directory', { params });
    return response.data;
  },
  diagnoseCoverage: async (params: {
    state?: string;
    district?: string;
    city?: string;
    town?: string;
    locality?: string;
    postalCode?: string;
    address?: string;
    placeId?: string;
    lat?: number;
    lng?: number;
    accuracyMeters?: number;
    locationSource?: string;
    userRole?: string;
  }) => {
    const response = await axiosInstance.post('/api/admin/cities/diagnostics', params);
    return response.data;
  },
  getLocationDiagnostics: async (params?: { limit?: number; appSource?: string; status?: string }) => {
    const response = await axiosInstance.get('/api/admin/cities/location-diagnostics', { params });
    return response.data;
  },

  // Authoritative Location Catalogue
  getCatalogueTowns: async (districtId: string): Promise<{ towns: Array<{ name: string; displayName: string; isAlreadyAdded: boolean }> }> => {
    const response = await axiosInstance.get(`/api/admin/cities/${districtId}/catalogue-towns`);
    return response.data;
  },
  getCatalogueAreas: async (districtId: string, params?: { townId?: string; townName?: string }): Promise<{ areas: Array<{ name: string; cityTown: string; postalCodes: string[]; isAlreadyAdded: boolean }> }> => {
    const response = await axiosInstance.get(`/api/admin/cities/${districtId}/catalogue-areas`, { params });
    return response.data;
  },

  // Google Places Search & Coordinate Diagnostics via Backend
  searchPlaces: async (query: string) => {
    const response = await axiosInstance.get('/api/locations/search', { params: { q: query } });
    return response.data;
  },
  getPlaceDetails: async (placeId: string) => {
    const response = await axiosInstance.get('/api/locations/place-details', { params: { placeId } });
    return response.data;
  },
  checkLocationServiceability: async (params: {
    districtId?: string;
    townId?: string;
    serviceAreaId?: string;
    state?: string;
    district?: string;
    town?: string;
    serviceArea?: string;
    postalCode?: string;
    lat?: number;
    lng?: number;
    accuracyMeters?: number;
    locationSource?: string;
  }) => {
    const response = await axiosInstance.get('/api/serviceability/check', { params });
    return response.data;
  },

  // Region Hierarchy Dashboard, Multi-Polygon Geometries & Configuration Publishing
  getHierarchyTree: async () => {
    const response = await axiosInstance.get('/api/admin/cities/hierarchy');
    return response.data;
  },
  listAreaGeometries: async (districtId: string, areaId: string) => {
    const response = await axiosInstance.get(`/api/admin/cities/${districtId}/service-areas/${areaId}/geometries`);
    return response.data;
  },
  createAreaGeometry: async (
    districtId: string,
    areaId: string,
    payload: { name?: string; geoJson?: any; polygon?: any; priority?: number; isActive?: boolean; isDraft?: boolean }
  ) => {
    const response = await axiosInstance.post(`/api/admin/cities/${districtId}/service-areas/${areaId}/geometries`, payload);
    return response.data;
  },
  updateAreaGeometry: async (
    districtId: string,
    areaId: string,
    geomId: string,
    payload: { name?: string; geoJson?: any; polygon?: any; priority?: number; isActive?: boolean; isDraft?: boolean }
  ) => {
    const response = await axiosInstance.put(`/api/admin/cities/${districtId}/service-areas/${areaId}/geometries/${geomId}`, payload);
    return response.data;
  },
  deleteAreaGeometry: async (districtId: string, areaId: string, geomId: string) => {
    const response = await axiosInstance.delete(`/api/admin/cities/${districtId}/service-areas/${areaId}/geometries/${geomId}`);
    return response.data;
  },
  publishConfiguration: async (summary?: string) => {
    const response = await axiosInstance.post('/api/admin/cities/config/publish', { summary });
    return response.data;
  },
  getConfigVersions: async () => {
    const response = await axiosInstance.get('/api/admin/cities/config/versions');
    return response.data;
  },
  updateAccuracyPolicy: async (payload: {
    excellentAccuracyMeters?: number;
    acceptableAccuracyMeters?: number;
    maxGpsAgeMs?: number;
    allowBoundaryPoints?: boolean;
  }) => {
    const response = await axiosInstance.put('/api/admin/cities/config/policy', payload);
    return response.data;
  },
};
