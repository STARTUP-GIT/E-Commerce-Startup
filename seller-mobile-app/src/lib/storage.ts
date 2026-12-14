import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

// Keys containing credentials that MUST stay in hardware/OS encrypted SecureStore
const SECURE_KEY_MAP: Record<string, string> = {
  seller_token: 'atlasbasket_seller_token',
  seller_refresh_token: 'atlasbasket_seller_refresh_token',
};

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

// Memory cache for synchronous lookups in axios interceptors
const memoryStore: Record<string, string | null> = {};

function isSensitiveKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(SECURE_KEY_MAP, key);
}

function isUsableValue(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

async function readAndMigrateSecureKey(key: string): Promise<string | null> {
  const secureKey = SECURE_KEY_MAP[key];
  try {
    const secureVal = await SecureStore.getItemAsync(secureKey);
    if (isUsableValue(secureVal)) {
      memoryStore[key] = secureVal;
      // Ensure any stale legacy copy in AsyncStorage is removed
      AsyncStorage.removeItem(key).catch(() => {});
      return secureVal;
    }
    if (secureVal !== null) {
      await SecureStore.deleteItemAsync(secureKey).catch(() => {});
    }
  } catch {
    await SecureStore.deleteItemAsync(secureKey).catch(() => {});
  }

  // One-time safe migration from legacy AsyncStorage
  try {
    const legacyVal = await AsyncStorage.getItem(key);
    if (isUsableValue(legacyVal)) {
      await SecureStore.setItemAsync(secureKey, legacyVal, SECURE_OPTIONS);
      await AsyncStorage.removeItem(key).catch(() => {});
      memoryStore[key] = legacyVal;
      return legacyVal;
    }
    if (legacyVal !== null) {
      await AsyncStorage.removeItem(key).catch(() => {});
    }
  } catch {
    // Ignore AsyncStorage read errors
  }

  memoryStore[key] = null;
  return null;
}

export const appStorage = {
  async getItem(key: string): Promise<string | null> {
    if (isSensitiveKey(key)) {
      return readAndMigrateSecureKey(key);
    }
    try {
      const val = await AsyncStorage.getItem(key);
      memoryStore[key] = val;
      return val;
    } catch {
      return memoryStore[key] || null;
    }
  },

  getItemSync(key: string): string | null {
    return memoryStore[key] ?? null;
  },

  async setItem(key: string, value: string): Promise<void> {
    if (isSensitiveKey(key)) {
      const secureKey = SECURE_KEY_MAP[key];
      if (!isUsableValue(value)) {
        await appStorage.removeItem(key);
        return;
      }
      memoryStore[key] = value;
      try {
        await SecureStore.setItemAsync(secureKey, value, SECURE_OPTIONS);
        await AsyncStorage.removeItem(key).catch(() => {});
      } catch {
        console.warn(`Failed to persist secure key: ${key}`);
      }
      return;
    }

    memoryStore[key] = value;
    try {
      await AsyncStorage.setItem(key, value);
    } catch {
      console.warn(`Failed to persist key: ${key}`);
    }
  },

  async removeItem(key: string): Promise<void> {
    delete memoryStore[key];
    if (isSensitiveKey(key)) {
      const secureKey = SECURE_KEY_MAP[key];
      await Promise.all([
        SecureStore.deleteItemAsync(secureKey).catch(() => {}),
        AsyncStorage.removeItem(key).catch(() => {}),
      ]);
      return;
    }
    try {
      await AsyncStorage.removeItem(key);
    } catch {
      console.warn(`Failed to remove key: ${key}`);
    }
  },

  async preload(): Promise<void> {
    try {
      await Promise.all([
        readAndMigrateSecureKey('seller_token'),
        readAndMigrateSecureKey('seller_refresh_token'),
        appStorage.getItem('seller_user'),
      ]);
    } catch {
      console.warn('Failed to preload seller storage');
    }
  },
};
