import axiosInstance from './api.service';
import { API_ROUTES } from '../config/api';

export interface StateInfo {
  name: string;
  isEnabled: boolean;
}

export interface DistrictInfo {
  name: string;
  isEnabled: boolean;
}

export interface Address {
  id: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  city: string;
  district?: string;
  state: string;
  postalCode: string;
  country?: string;
  type?: string;
  label?: string;
  isDefault: boolean;
  latitude?: number | null;
  longitude?: number | null;
  doorNo?: string;
  buildingName?: string;
  street?: string;
  cross?: string;
  area?: string;
  sublocality?: string;
  locality?: string;
  landmark?: string;
  formattedAddress?: string;
  placeId?: string;
  locationSource?: string;
  accuracyMeters?: number | null;
  lastLocationUpdatedAt?: string | null;
}

export const locationService = {
  getStates: async (): Promise<{ states: StateInfo[]; allStates: StateInfo[]; districtRequired: boolean }> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.addresses.states);
      return {
        states: res.data?.states || [],
        allStates: res.data?.allStates || res.data?.states || [],
        districtRequired: res.data?.districtRequired !== false,
      };
    } catch {
      return {
        states: [],
        allStates: [],
        districtRequired: true,
      };
    }
  },

  getDistricts: async (state: string): Promise<{ districts: DistrictInfo[]; allDistricts: DistrictInfo[] }> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.addresses.districts(state));
      return {
        districts: res.data?.districts || [],
        allDistricts: res.data?.allDistricts || res.data?.districts || [],
      };
    } catch {
      return { districts: [], allDistricts: [] };
    }
  },

  getAddresses: async (): Promise<Address[]> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.addresses.list);
      return res.data?.addresses || res.data || [];
    } catch {
      return [];
    }
  },

  createAddress: async (payload: Partial<Address>): Promise<Address> => {
    const res = await axiosInstance.post(API_ROUTES.addresses.create, payload);
    return res.data?.address || res.data;
  },

  updateAddress: async (id: string, payload: Partial<Address>): Promise<Address> => {
    const res = await axiosInstance.put(API_ROUTES.addresses.byId(id), payload);
    return res.data?.address || res.data;
  },

  setDefaultAddress: async (id: string): Promise<any> => {
    const res = await axiosInstance.patch(API_ROUTES.addresses.setDefault(id));
    return res.data;
  },

  deleteAddress: async (id: string): Promise<any> => {
    const res = await axiosInstance.delete(API_ROUTES.addresses.byId(id));
    return res.data;
  },

  resolveCoordinates: async (
    latitude: number,
    longitude: number,
    options?: { accuracyMeters?: number | null; locationSource?: string; timestamp?: string }
  ): Promise<any> => {
    try {
      const res = await axiosInstance.post(API_ROUTES.locations.resolve, {
        latitude,
        longitude,
        accuracyMeters: options?.accuracyMeters ?? undefined,
        locationSource: options?.locationSource || 'DEVICE_GPS',
        timestamp: options?.timestamp,
        role: 'CUSTOMER',
        userRole: 'CUSTOMER',
        source: 'CUSTOMER_MOBILE',
      });
      return res.data;
    } catch (err: any) {
      console.warn('Coordinates resolution API failed:', err.message);
      return null;
    }
  },

  searchAddresses: async (
    query: string,
    options?: { city?: string; sessionToken?: string; lat?: number; lng?: number }
  ): Promise<any[]> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.locations.search, {
        params: {
          q: query,
          city: options?.city,
          sessionToken: options?.sessionToken,
          lat: options?.lat,
          lng: options?.lng,
        },
      });
      return res.data?.results || [];
    } catch (err: any) {
      console.warn('Address search API failed:', err.message);
      return [];
    }
  },

  getPlaceDetails: async (
    placeId: string,
    sessionToken?: string
  ): Promise<{ place: any; serviceability?: any } | null> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.locations.placeDetails, {
        params: { placeId, sessionToken, role: 'CUSTOMER', userRole: 'CUSTOMER' },
      });
      const place = res.data?.place || res.data?.resolvedLocation || null;
      if (!place) return null;
      return { place, serviceability: res.data?.serviceability || null };
    } catch (err: any) {
      console.warn('Place details API failed:', err.message);
      return null;
    }
  },

  checkServiceability: async (
    state: string,
    district: string,
    districtId?: string,
    extra?: {
      city?: string;
      town?: string;
      serviceArea?: string;
      locality?: string;
      postalCode?: string;
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number | null;
      locationSource?: string;
      placeId?: string;
      formattedAddress?: string;
    }
  ): Promise<any> => {
    try {
      const queryParams = new URLSearchParams();
      if (state) queryParams.set('state', state);
      if (district) queryParams.set('district', district);
      if (districtId && extra?.latitude === undefined) queryParams.set('districtId', districtId);
      if (extra?.city) queryParams.set('city', extra.city);
      if (extra?.town) queryParams.set('town', extra.town);
      if (extra?.serviceArea && extra?.latitude === undefined) queryParams.set('serviceArea', extra.serviceArea);
      if (extra?.locality) queryParams.set('locality', extra.locality);
      if (extra?.postalCode) queryParams.set('postalCode', extra.postalCode);
      if (extra?.placeId) queryParams.set('placeId', extra.placeId);
      if (extra?.formattedAddress) queryParams.set('formattedAddress', extra.formattedAddress);
      if (extra?.latitude !== undefined && extra?.longitude !== undefined) {
        queryParams.set('lat', String(extra.latitude));
        queryParams.set('lng', String(extra.longitude));
      }
      if (extra?.accuracyMeters !== null && extra?.accuracyMeters !== undefined) {
        queryParams.set('accuracyMeters', String(Math.round(extra.accuracyMeters)));
      }
      if (extra?.locationSource) {
        queryParams.set('locationSource', extra.locationSource);
      }
      queryParams.set('role', 'CUSTOMER');
      queryParams.set('userRole', 'CUSTOMER');
      queryParams.set('source', 'CUSTOMER_MOBILE');

      const res = await axiosInstance.get(
        `${API_ROUTES.locations.checkServiceability}?${queryParams.toString()}`,
        { headers: { 'Cache-Control': 'no-cache' } }
      );
      return res.data;
    } catch (err: any) {
      console.warn('Location serviceability API failed:', err.message);
      return {
        isServiceable: false,
        serviceable: false,
        status: 'SERVICEABILITY_CHECK_FAILED',
        message: 'Unable to verify delivery availability right now. Please retry.',
      };
    }
  },

  getConfigVersion: async (): Promise<number | null> => {
    try {
      const res = await axiosInstance.get(API_ROUTES.locations.version, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      return Number(res.data?.version ?? res.data?.configurationVersion) || null;
    } catch {
      return null;
    }
  },

  getAvailableCities: async (): Promise<any[]> => {
    try {
      const res = await axiosInstance.get(`${API_ROUTES.locations.availableCities}?role=CUSTOMER`);
      return res.data?.cities || [];
    } catch {
      return [];
    }
  },

  submitLocationRequest: async (payload: {
    state: string;
    district: string;
    city?: string;
    locality?: string;
    postalCode?: string;
    latitude?: number;
    longitude?: number;
    formattedAddress?: string;
    placeId?: string;
    requesterName?: string;
    requesterEmail?: string;
    requesterPhone?: string;
    notes?: string;
    requestType?: 'CUSTOMER' | 'SELLER';
    source?: string;
  }): Promise<any> => {
    const res = await axiosInstance.post(API_ROUTES.locations.request, {
      ...payload,
      requestType: payload.requestType || 'CUSTOMER',
      source: payload.source || 'CUSTOMER_MOBILE',
    });
    return res.data;
  },
};
