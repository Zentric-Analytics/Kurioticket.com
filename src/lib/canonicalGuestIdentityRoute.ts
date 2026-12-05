import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "./rate-limit";
import { approvedGuestIdentityPolicy } from "./canonicalGuestIdentityPolicy";
import { canonicalGuestActor, canonicalGuestCookie, readCanonicalGuestCredential } from "./canonicalGuestCredential";
import { canonicalGuestIdentity } from "@/services/guestIdentityService";

/** Independent of Analytics. This endpoint must remain disabled until the
 * complete service-purpose, retention and Admin rollout is approved. */
export function createCanonicalGuestIdentityHandlers(
  expected: "web" | "native", authenticate: (request: Request) => Promise<{ userId: string } | null>,
) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, {
    status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-Kt-Guest-Identity" },
  });
  const cookie = { path: "/api", httpOnly: true, secure: true, sameSite: "lax" as const };

  async function handle(request: Request, reset: boolean) {
    const policy = approvedGuestIdentityPolicy();
    if (!policy) return json({ available: false }, 404);
    try {
      const actor = canonicalGuestActor(request, !(await authenticate(request)));
      if (actor.kind !== "guest" || (expected === "web" ? actor.scope.transport !== "web" : actor.scope.transport === "web"))
        return json({ error: "Guest access required." }, 403);
      if (!checkRateLimit("canonical-guest:" + expected + ":" + getClientIp(request), 20, 60_000).allowed)
        return json({ error: "Too many requests." }, 429);
      const credential = readCanonicalGuestCredential(request, actor.scope);
      if (reset) {
        await canonicalGuestIdentity.retire(actor, credential);
        const response = json({ available: true, reset: true });
        if (expected === "web") response.cookies.set(canonicalGuestCookie, "", { ...cookie, maxAge: 0 });
        return response;
      }
      const result = await canonicalGuestIdentity.issueOrReuse(actor, credential, policy, new Date());
      if (!result) return json({ available: false }, 503);
      // The web credential is HttpOnly. Neither transport receives the Admin ID.
      const response = json({ available: true, expiresAt: result.credentialExpiresAt.toISOString(),
        ...(expected === "native" ? { credential: result.credential } : {}) });
      if (expected === "web") response.cookies.set(canonicalGuestCookie, result.credential, { ...cookie,
        maxAge: Math.max(0, Math.floor((+result.credentialExpiresAt - Date.now()) / 1000)) });
      return response;
    } catch { return json({ error: "Guest identity unavailable." }, 503); }
  }

  return { POST: (request: Request) => handle(request, false), DELETE: (request: Request) => handle(request, true) };
}
