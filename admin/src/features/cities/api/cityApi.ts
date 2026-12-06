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
  getLocationRequestsSummary: async () => {
    const response = await axiosInstance.get('/api/admin/location-requests/summary');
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
  }) => {
    const response = await axiosInstance.get('/api/serviceability/check', { params });
    return response.data;
  },
};
