import { operationalSearchTransport } from "./operationalSearchSession";
import { getPublicEnvironment } from "./stagingSafety";
import type { GuestIdentityActor, GuestIdentityScope } from "@/services/guestIdentityCore";

export const canonicalGuestCookie = "kt_guest_identity";
export const canonicalGuestHeader = "x-kt-guest-identity";
const tokenPattern = /^[A-Za-z0-9_-]{43}$/;

function cookies(request: Request) {
  return (request.headers.get("cookie") ?? "").split(";").map(value => value.trim());
}

/** An unresolved or restricted account must not be treated as an anonymous
 * actor merely because its ordinary account authorization failed. */
export function canonicalGuestScope(request: Request): GuestIdentityScope | null {
  if (request.headers.has("authorization")) return null;
  if (cookies(request).some(value => /^(?:__Secure-|__Host-)?(?:next-auth|authjs)\.session-token(?:\.\d+)?=/.test(value))) return null;
  const transport = operationalSearchTransport(request);
  if (!transport) return null;
  if (transport !== "web" && request.headers.has("cookie")) return null;
  return { environment: getPublicEnvironment(), transport };
}

export function canonicalGuestActor(request: Request, verifiedAnonymous: boolean): GuestIdentityActor {
  const scope = verifiedAnonymous ? canonicalGuestScope(request) : null;
  return scope ? { kind: "guest", scope } : { kind: "unverified" };
}

export function readCanonicalGuestCredential(request: Request, scope: GuestIdentityScope): string | null {
  const values = scope.transport === "web"
    ? cookies(request).filter(value => value.startsWith(canonicalGuestCookie + "=")).map(value => value.slice(canonicalGuestCookie.length + 1))
    : [request.headers.get(canonicalGuestHeader) ?? ""];
  return values.length === 1 && tokenPattern.test(values[0]) ? values[0] : null;
}
