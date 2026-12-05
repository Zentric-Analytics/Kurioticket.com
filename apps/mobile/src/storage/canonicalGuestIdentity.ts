import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { readStoredSession } from "./sessionStorage";
import { getSessionRevision } from "./sessionEvents";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
type Credential = { credential: string; expiresAt: string };
let pending: Promise<string | null> | null = null;
let unavailableUntil = 0;

function storageKey(base: string) {
  // Staging-only initial release. Do not send this identity to arbitrary hosts.
  return process.env.EXPO_PUBLIC_KT_CANONICAL_GUEST_IDENTITY === "true" &&
    base === "https://staging.kurioticket.com" && (Platform.OS === "android" || Platform.OS === "ios")
    ? "kt.guest-identity.staging." + Platform.OS : null;
}

/** Keep disabled clients on their original preparation path. */
export function nativeCanonicalGuestEnabled(base: string): boolean {
  return storageKey(base) !== null;
}

/** Independent of the Analytics coordinator. Only admitted anonymous
 * operations can request or send the credential, never a registered request. */
export function ensureNativeCanonicalGuest(base: string): Promise<string | null> {
  const key = storageKey(base);
  if (!key || unavailableUntil > Date.now()) return Promise.resolve(null);
  if (pending) return pending;
  pending = (async () => {
    const generation = getSessionRevision();
    const stillGuest = async () => !(await readStoredSession()) && generation === getSessionRevision();
    if (!(await stillGuest())) return null;
    // Storage exceptions are not evidence of a new guest.
    const raw = await SecureStore.getItemAsync(key);
    const existing = raw ? JSON.parse(raw) as Credential : null;
    if (existing && tokenPattern.test(existing.credential) && Date.parse(existing.expiresAt) > Date.now())
      return await stillGuest() ? existing.credential : null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(base + "/api/mobile/v1/identity/guest-identity", {
        method: "POST", credentials: "omit", signal: controller.signal,
        headers: { Accept: "application/json", "X-Mobile-Platform": Platform.OS },
      });
      if (!response.ok) { unavailableUntil = Date.now() + 30000; return null; }
      const result = await response.json() as Credential;
      if (!tokenPattern.test(result.credential) || !(Date.parse(result.expiresAt) > Date.now()) || !(await stillGuest())) return null;
      await SecureStore.setItemAsync(key, JSON.stringify(result), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      return await stillGuest() ? result.credential : null;
    } finally { clearTimeout(timer); }
  })().catch(() => null).finally(() => { pending = null; });
  return pending;
}


/** Consent may present an already-held guest credential, but cannot create
 * a canonical identity or reset its lifetime. */
export async function readNativeCanonicalGuest(base: string): Promise<string | null> {
  const key = storageKey(base);
  if (!key) return null;
  try {
    const revision = getSessionRevision();
    if (await readStoredSession()) return null;
    const raw = await SecureStore.getItemAsync(key);
    const value = raw ? JSON.parse(raw) as Credential : null;
    return value && tokenPattern.test(value.credential) && Date.parse(value.expiresAt) > Date.now()
      && revision === getSessionRevision() && !(await readStoredSession()) ? value.credential : null;
  } catch { return null; }
}
