import { AppState, Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { getApiBaseUrl } from "../../config/apiUrl";
import { readSession, subscribeSession } from "../../storage/sessionStorage";
import { parseAccountAnalyticsPreference } from "../../../../../src/lib/accountAnalyticsPreference";
import { AccountAnalyticsAuthorityRejected, VisitorIdentityCoordinator, type IdentitySession, type StoredVisitorIdentity } from "./visitorIdentityCoordinator";

const STORAGE_KEY = "kurioticket.analytics-visitor.v1";
// A new review is requested once on existing installations and new users.
// Keep the original storage key and previously issued visitor credential.
const POLICY_VERSION = "analytics-visitor-v2";
const webStorage = () => (globalThis as { localStorage?: Storage }).localStorage;

async function readIdentity() {
  const value = Platform.OS === "web" ? webStorage()?.getItem(STORAGE_KEY) : await SecureStore.getItemAsync(STORAGE_KEY);
  return value ? JSON.parse(value) : null;
}

async function writeIdentity(value: StoredVisitorIdentity) {
  const encoded = JSON.stringify(value);
  if (Platform.OS === "web") {
    const storage = webStorage();
    if (!storage) throw new Error("Storage unavailable.");
    storage.setItem(STORAGE_KEY, encoded);
  } else await SecureStore.setItemAsync(STORAGE_KEY, encoded, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
}

async function identityRequest(path: "visitor" | "merge", method: "GET" | "POST" | "DELETE", token: string | null, session: IdentitySession = null) {
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  if (!base.ok) throw new Error("Analytics connection unavailable.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base.baseUrl}/api/mobile/v1/identity/${path}`, {
      method,
      credentials: "omit",
      signal: controller.signal,
      headers: {
        Accept: "application/json",
        "Content-Type": "application/json",
        "X-Mobile-Platform": Platform.OS,
        ...(token ? { "x-kt-visitor": token } : {}),
        ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
      },
      ...(path === "visitor" && method === "POST" ? { body: JSON.stringify({ analytics: true, policyVersion: POLICY_VERSION }) } : {}),
    });
    if (!response.ok) throw new Error("Analytics connection unavailable.");
    return await response.json() as { visitorToken?: string; merged?: boolean; analyticsTracking?: string; linked?: boolean };
  } finally { clearTimeout(timeout); }
}

async function accountPreferenceRequest(session: NonNullable<IdentitySession>, mutation?: { revision: number; choice: "granted" | "declined" }) {
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  if (!base.ok) throw new Error("Account preferences unavailable.");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${base.baseUrl}/api/mobile/v1/identity/account-consent`, {
      method: mutation ? "PUT" : "GET", credentials: "omit", signal: controller.signal,
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-Mobile-Platform": Platform.OS, Authorization: `Bearer ${session.token}` },
      ...(mutation ? { body: JSON.stringify({ accountId: session.user.id, ...mutation }) } : {}),
    });
    if (!mutation && (response.status === 401 || response.status === 404)) {
      throw new AccountAnalyticsAuthorityRejected("Account preferences unavailable.");
    }
    if (!response.ok && response.status !== 409) throw new Error("Account preferences unavailable.");
    const preference = parseAccountAnalyticsPreference(await response.json());
    if (!preference || preference.accountId !== session.user.id) throw new Error("Account preferences unavailable.");
    return { preference, conflict: response.status === 409 };
  } finally { clearTimeout(timeout); }
}

export const visitorIdentity = new VisitorIdentityCoordinator({
  readAccountPreference: async session => (await accountPreferenceRequest(session)).preference,
  writeAccountPreference: (session, revision, choice) => accountPreferenceRequest(session, { revision, choice }),
  reviewVersion: POLICY_VERSION,
  read: readIdentity,
  write: writeIdentity,
  verifyVisitor: async (token, session) => {
    const result = await identityRequest("visitor", "GET", token, session);
    if ((result.analyticsTracking !== "disabled" && result.analyticsTracking !== "enabled") || typeof result.linked !== "boolean") {
      throw new Error("Analytics connection unavailable.");
    }
    return result.analyticsTracking === "enabled" && result.linked === Boolean(session);
  },
  grant: async (token, session) => {
    const result = await identityRequest("visitor", "POST", token, session);
    if (result.analyticsTracking !== "enabled" || !result.visitorToken) throw new Error("Analytics connection unavailable.");
    return result.visitorToken;
  },
  merge: async (token, session) => {
    const result = await identityRequest("merge", "POST", token, session);
    return { merged: result.merged === true, visitorToken: result.visitorToken };
  },
  withdraw: async token => {
    const result = await identityRequest("visitor", "DELETE", token);
    if (result.analyticsTracking !== "disabled") throw new Error("Analytics withdrawal is pending.");
  },
});

/** Report a completed, explicit guest choice on an already existing search
 * session; no new operational or analytics credential is requested here. */
export async function reportGuestAnalyticsPreference(credential: string, enabled: boolean) {
  const state = visitorIdentity.snapshot();
  if (!state.loaded || state.error || state.pending || state.choice !== (enabled ? "granted" : "declined")) return;
  const token = enabled ? visitorIdentity.existingGuestToken() : null;
  if (enabled && !token) return;
  const base = getApiBaseUrl(Platform.OS, __DEV__);
  if (!base.ok) return;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(`${base.baseUrl}/api/mobile/v1/identity/guest-consent`, {
      method: "POST", credentials: "omit", signal: controller.signal,
      headers: { "Content-Type": "application/json", "X-Mobile-Platform": Platform.OS,
        "X-Kt-Search-Session": credential, ...(token ? { "x-kt-visitor": token } : {}) },
      body: JSON.stringify({ choice: enabled ? "granted" : "declined" }),
    });
  } catch { /* The next necessary operation still carries its choice evidence. */ }
  finally { clearTimeout(timeout); }
}

export function startVisitorIdentity() {
  let sessionEvents = 0;
  let active = true;
  const unsubscribe = subscribeSession(session => { sessionEvents += 1; void visitorIdentity.transition(session); });
  const refresh = async (accountOnly = false) => {
    const revision = sessionEvents;
    let session: Awaited<ReturnType<typeof readSession>>;
    try { session = await readSession(); }
    catch {
      if (active && revision === sessionEvents) visitorIdentity.sessionUnavailable();
      return;
    }
    if (!active || revision !== sessionEvents) return;
    if (accountOnly && !session) {
      await visitorIdentity.transition(null);
      return;
    }
    await visitorIdentity.transition(session);
    await visitorIdentity.refresh();
  };
  void refresh();
  const subscription = AppState.addEventListener("change", state => { if (state === "active") void refresh(); });
  const interval = setInterval(() => { if (AppState.currentState === "active") void refresh(true); }, 30_000);
  return () => { active = false; clearInterval(interval); unsubscribe(); subscription.remove(); };
}
