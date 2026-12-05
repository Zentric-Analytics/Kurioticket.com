import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { readStoredSession } from "./sessionStorage";
import { getSessionRevision } from "./sessionEvents";

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
type Credential = { credential: string; expiresAt: string };
let pending: Promise<string | null> | null = null;
let unavailableUntil = 0;
let refreshAfter = 0;
let refreshedCredential: string | null = null;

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
  if (!key) return Promise.resolve(null);
  if (pending) return pending;
  pending = (async () => {
    const generation = getSessionRevision();
    const stillGuest = async () => !(await readStoredSession()) && generation === getSessionRevision();
    if (!(await stillGuest())) return null;
    // Storage exceptions are not evidence of a new guest.
    const raw = await SecureStore.getItemAsync(key);
    const existing = raw ? JSON.parse(raw) as Credential : null;
    const presented = existing && tokenPattern.test(existing.credential) ? existing.credential : null;
    // Even after a locally recorded expiry, let the server decide whether
    // this proved token is still renewable (e.g. a lost renewal response).
    // Never create a replacement just because the app's clock is different.
    const held = async () => presented && Date.parse(existing!.expiresAt) > Date.now() && await stillGuest()
      ? presented : null;
    if (unavailableUntil > Date.now() || (presented && presented === refreshedCredential && refreshAfter > Date.now()))
      return held();
    if (!(await stillGuest())) return null;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await fetch(base + "/api/mobile/v1/identity/guest-identity", {
        method: "POST", credentials: "omit", signal: controller.signal,
        headers: { Accept: "application/json", "X-Mobile-Platform": Platform.OS,
          ...(presented ? { "X-Kt-Guest-Identity": presented } : {}) },
      });
      if (!response.ok) { unavailableUntil = Date.now() + 30000; return held(); }
      const result = await response.json() as Credential;
      if (!tokenPattern.test(result.credential) || !(Date.parse(result.expiresAt) > Date.now()) || !(await stillGuest())) return null;
      await SecureStore.setItemAsync(key, JSON.stringify(result), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
      if (!(await stillGuest())) return null;
      const now = Date.now();
      refreshedCredential = result.credential;
      // Coalesce bursts of operational requests, not days of guest activity.
      refreshAfter = now + Math.max(0, Math.min(10_000, (Date.parse(result.expiresAt) - now) / 2));
      return result.credential;
    } catch {
      unavailableUntil = Date.now() + 30000;
      return held();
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
