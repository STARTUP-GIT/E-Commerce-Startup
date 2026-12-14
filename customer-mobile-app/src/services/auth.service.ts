import axiosInstance, { STORAGE_KEYS } from './api.service';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { API_ROUTES } from '../config/api';
import {
  clearAllCustomerTokens,
  getSecureToken,
  setSecureToken,
} from './secureStorage';

export interface User {
  id: string;
  email: string;
  username: string;
  firstName: string;
  lastName?: string;
  phone?: string;
  avatarUrl?: string;
  role?: string;
  addresses?: any[];
}

export const authService = {
  googleLogin: async (idToken: string): Promise<{ user: User; token: string }> => {
    const res = await axiosInstance.post(API_ROUTES.auth.google, {
      idToken,
      provider: 'google',
    });
    const { user, token, refreshToken } = res.data;
    if (!user || !token) {
      throw new Error('Google sign-in did not return a valid customer session.');
    }

    await setSecureToken(STORAGE_KEYS.TOKEN, token);
    if (refreshToken) {
      await setSecureToken(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
    }
    await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    return { user, token };
  },

  login: async (identifier: string, password: string):Promise<{ user: User; token: string }> => {
    const res = await axiosInstance.post(API_ROUTES.auth.login, {
      identifier,
      password,
    });
    const { user, token, refreshToken } = res.data;
    if (token) {
      await setSecureToken(STORAGE_KEYS.TOKEN, token);
    }
    if (refreshToken) {
      await setSecureToken(STORAGE_KEYS.REFRESH_TOKEN, refreshToken);
    }
    if (user) {
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    }
    return { user, token };
  },

  register: async (payload: {
    firstName: string;
    lastName?: string;
    username: string;
    email: string;
    password: string;
    phone?: string;
  }): Promise<{ user: User; token?: string }> => {
    const res = await axiosInstance.post(API_ROUTES.auth.register, payload);
    return res.data;
  },

  getProfile: async (): Promise<User> => {
    const res = await axiosInstance.get(API_ROUTES.auth.profile);
    const user = res.data?.user || res.data;
    if (user) {
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    }
    return user;
  },

  editProfile: async (payload: {
    firstName?: string;
    lastName?: string;
    username?: string;
    phone?: string;
    avatarUrl?: string;
  }): Promise<User> => {
    const res = await axiosInstance.put(API_ROUTES.auth.profileEdit, payload);
    const user = res.data?.user || res.data;
    if (user) {
      await AsyncStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(user));
    }
    return user;
  },

  forgotPassword: async (email: string): Promise<any> => {
    const res = await axiosInstance.post(API_ROUTES.auth.forgotPassword, { email });
    return res.data;
  },

  logout: async (): Promise<void> => {
    try {
      await axiosInstance.post(API_ROUTES.auth.logout);
    } catch {
      // Ignore network errors on logout
    } finally {
      await clearAllCustomerTokens();
      await AsyncStorage.removeItem(STORAGE_KEYS.USER).catch(() => {});
    }
  },

  deleteAccount: async (): Promise<void> => {
    try {
      await axiosInstance.delete(API_ROUTES.auth.deleteAccount);
    } finally {
      await clearAllCustomerTokens();
      await AsyncStorage.removeItem(STORAGE_KEYS.USER).catch(() => {});
    }
  },

  getCurrentStoredUser: async (): Promise<User | null> => {
    try {
      const raw = await AsyncStorage.getItem(STORAGE_KEYS.USER);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  },

  getToken: async (): Promise<string | null> => {
    return getSecureToken(STORAGE_KEYS.TOKEN);
  },
};
