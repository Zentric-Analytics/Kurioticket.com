import * as SecureStore from "expo-secure-store";
import { Platform } from "react-native";
import { getApiBaseUrl } from "../config/apiUrl";
import { readStoredSession } from "./sessionStorage";

export type GuestProfile = { id: string; expiresAt: string; searches: { id: string; type: string; origin: string | null; destination: string | null; createdAt: string }[]; handoffs: { id: string; type: string; provider: string; route: string | null; createdAt: string }[] };
type Saved = { token: string; expiresAt: string };
type Result = { available?: boolean; profile: GuestProfile | null; credential?: string };
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
function storageKey(base: string) {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  if (base !== "https://kurioticket.com" && base !== "https://staging.kurioticket.com" && base !== "https://www.kurioticket.com") return null;
  return "kt.guest-service." + Platform.OS + "." + (base.includes("staging.") ? "staging" : base.includes("www.") ? "www" : "production");
}
const cached = new Map<string, Promise<Saved | null>>();
function valid(value: Saved | null): value is Saved {
  return !!value && tokenPattern.test(value.token) && Number.isFinite(Date.parse(value.expiresAt)) && Date.parse(value.expiresAt) > Date.now();
}
async function stored(key: string): Promise<Saved | null> {
  if (!cached.has(key)) cached.set(key, SecureStore.getItemAsync(key).then((raw) => {
    try { const data = raw ? JSON.parse(raw) as Saved : null; return valid(data) ? data : null; } catch { return null; }
  }).catch(() => null));
  const value = await cached.get(key);
  return valid(value ?? null) ? value! : null;
}
export async function readNativeGuestServiceCredential(base: string) {
  const key = storageKey(base);
  return key ? (await stored(key))?.token ?? null : null;
}
async function assertGuest() {
  const session = await readStoredSession();
  if (session?.token) throw new Error("Guest history is only available while signed out");
}
let mutation: Promise<Result> | null = null;
export function guestServiceProfileRequest(method: "GET" | "POST" | "DELETE"): Promise<Result> {
  if (mutation) return mutation;
  const run = async (): Promise<Result> => {
    const base = getApiBaseUrl(Platform.OS, __DEV__);
    if (!base.ok) throw new Error("Guest history unavailable");
    const key = storageKey(base.baseUrl);
    if (!key) return { available: false, profile: null };
    await assertGuest();
    const current = await stored(key);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(base.baseUrl + "/api/mobile/v1/identity/guest-service-profile", {
        method, signal: controller.signal, headers: {
          "X-Mobile-Platform": Platform.OS, ...(current ? { "X-Kt-Guest-Service": current.token } : {}),
          ...(method === "POST" ? { "Content-Type": "application/json" } : {})
        }, ...(method === "POST" ? { body: JSON.stringify({ keepGuestSearchHistory: true }) } : {})
      });
      if (!response.ok) throw new Error("Guest history unavailable");
      const result: Result = await response.json();
      await assertGuest();
      if (method === "POST") {
        const value = result.profile && result.credential ? { token: result.credential, expiresAt: result.profile.expiresAt } : null;
        if (!valid(value)) throw new Error("Guest history credential unavailable");
        await SecureStore.setItemAsync(key, JSON.stringify(value), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
        cached.set(key, Promise.resolve(value));
      } else if (method === "DELETE") {
        cached.delete(key);
        await SecureStore.deleteItemAsync(key);
      }
      return { available: result.available, profile: result.profile ?? null };
    } finally { clearTimeout(timeout); }
  };
  if (method === "GET") return run();
  mutation = run().finally(() => { mutation = null; });
  return mutation;
}
