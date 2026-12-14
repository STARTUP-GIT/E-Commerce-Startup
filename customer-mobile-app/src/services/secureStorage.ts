import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

export const LEGACY_TOKEN_KEYS = {
  TOKEN: '@atlasbasket_token',
  REFRESH_TOKEN: '@atlasbasket_refresh_token',
} as const;

// SecureStore only allows [A-Za-z0-9._-] in key names on Android/iOS
const SECURE_KEY_MAP = {
  [LEGACY_TOKEN_KEYS.TOKEN]: 'atlasbasket_customer_token',
  [LEGACY_TOKEN_KEYS.REFRESH_TOKEN]: 'atlasbasket_customer_refresh_token',
} as const;

type SensitiveKey = keyof typeof SECURE_KEY_MAP;

const SECURE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
};

const SENSITIVE_KEY_SET = new Set<string>(Object.keys(SECURE_KEY_MAP));

export function isSensitiveTokenKey(key: string): key is SensitiveKey {
  return SENSITIVE_KEY_SET.has(key);
}

function isUsableTokenValue(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

export async function getSecureToken(key: SensitiveKey): Promise<string | null> {
  const secureKey = SECURE_KEY_MAP[key];
  try {
    const existing = await SecureStore.getItemAsync(secureKey);
    if (isUsableTokenValue(existing)) {
      // Ensure any leftover plaintext legacy copy in AsyncStorage is purged
      AsyncStorage.removeItem(key).catch(() => {});
      return existing;
    }
    if (existing !== null) {
      await SecureStore.deleteItemAsync(secureKey).catch(() => {});
    }
  } catch {
    // Attempt cleanup of potentially corrupted SecureStore entry
    await SecureStore.deleteItemAsync(secureKey).catch(() => {});
  }

  // One-time safe migration from legacy AsyncStorage
  try {
    const legacyValue = await AsyncStorage.getItem(key);
    if (isUsableTokenValue(legacyValue)) {
      await SecureStore.setItemAsync(secureKey, legacyValue, SECURE_OPTIONS);
      await AsyncStorage.removeItem(key).catch(() => {});
      return legacyValue;
    }
    if (legacyValue !== null) {
      await AsyncStorage.removeItem(key).catch(() => {});
    }
  } catch {
    // Ignore AsyncStorage read failure
  }

  return null;
}

export async function setSecureToken(key: SensitiveKey, value: string): Promise<void> {
  const secureKey = SECURE_KEY_MAP[key];
  if (!isUsableTokenValue(value)) {
    await removeSecureToken(key);
    return;
  }
  await SecureStore.setItemAsync(secureKey, value, SECURE_OPTIONS);
  await AsyncStorage.removeItem(key).catch(() => {});
}

export async function removeSecureToken(key: SensitiveKey): Promise<void> {
  const secureKey = SECURE_KEY_MAP[key];
  await Promise.all([
    SecureStore.deleteItemAsync(secureKey).catch(() => {}),
    AsyncStorage.removeItem(key).catch(() => {}),
  ]);
}

export async function clearAllCustomerTokens(): Promise<void> {
  await Promise.all([
    removeSecureToken(LEGACY_TOKEN_KEYS.TOKEN),
    removeSecureToken(LEGACY_TOKEN_KEYS.REFRESH_TOKEN),
  ]);
}
