import axiosInstance from '@/lib/axios/axiosInstance';

export const stateApi = {
  getStates: async () => {
    const response = await axiosInstance.get('/api/admin/states');
    return response.data;
  },
  listStates: async (params?: {
    search?: string;
    stateType?: 'ALL' | 'STATE' | 'UNION_TERRITORY';
    status?: 'ALL' | 'ENABLED' | 'DISABLED';
    sortBy?: string;
    sortOrder?: 'asc' | 'desc';
  }) => {
    const response = await axiosInstance.get('/api/admin/states', { params });
    return response.data;
  },
  getStateDetail: async (idOrName: string) => {
    const response = await axiosInstance.get(`/api/admin/states/${encodeURIComponent(idOrName)}`);
    return response.data;
  },
  syncIndiaStates: async () => {
    const response = await axiosInstance.post('/api/admin/states/sync-india');
    return response.data;
  },
  createState: async (payload: {
    name: string;
    code?: string;
    stateType?: 'STATE' | 'UNION_TERRITORY';
    subdivisionLabel?: string;
    lgdCode?: string;
    isActive?: boolean;
  }) => {
    const response = await axiosInstance.post('/api/admin/states', payload);
    return response.data;
  },
  updateState: async (
    id: string,
    payload: {
      name?: string;
      code?: string;
      stateType?: 'STATE' | 'UNION_TERRITORY';
      subdivisionLabel?: string;
      lgdCode?: string;
      isActive?: boolean;
      reason?: string;
    }
  ) => {
    const response = await axiosInstance.put(`/api/admin/states/${id}`, payload);
    return response.data;
  },
  deleteState: async (id: string) => {
    const response = await axiosInstance.delete(`/api/admin/states/${id}`);
    return response.data;
  },
};
