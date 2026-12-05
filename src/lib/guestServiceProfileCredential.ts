import { createHash, randomBytes } from "node:crypto";
import { operationalSearchTransport } from "./operationalSearchSession";

export const guestServiceProfileCookie = "kt_guest_service";
export const guestServiceProfileHeader = "x-kt-guest-service";
export const guestServiceProfileTtlSeconds = 90 * 24 * 60 * 60;
export const guestServiceProfileIdPattern = /^gp_[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const guestServiceTokenPattern = /^[A-Za-z0-9_-]{43}$/;

export function guestServiceProfileEnabled() {
  return process.env.KT_GUEST_SERVICE_PROFILE_ENABLED === "true";
}

export function newGuestServiceToken() {
  return randomBytes(32).toString("base64url");
}
export function hashGuestServiceToken(token: string) {
  return createHash("sha256").update("guest-service-profile:" + token).digest("hex");
}

/** Never accept an arbitrary ID or an Analytics token as profile authority. */
export function readGuestServiceCredential(request: Request) {
  if (request.headers.has("authorization")) return null;
  const transport = operationalSearchTransport(request);
  if (!transport) return null;
  const value = transport === "web"
    ? (request.headers.get("cookie") ?? "").split(";").map(v => v.trim())
        .find(v => v.startsWith(guestServiceProfileCookie + "="))?.slice(guestServiceProfileCookie.length + 1)
    : request.headers.get(guestServiceProfileHeader)?.trim();
  return value && guestServiceTokenPattern.test(value) ? { token: value, transport } : null;
}
