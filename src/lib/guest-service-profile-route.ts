import { NextResponse } from "next/server";
import { operationalSearchTransport } from "./operationalSearchSession";
import { guestServiceProfileCookie, guestServiceProfileEnabled } from "./guestServiceProfileCredential";
import { readBoundedJsonBody } from "./bounded-json-body";
import { checkRateLimit, getClientIp } from "./rate-limit";
import { createGuestServiceProfile, readGuestServiceProfile, deleteGuestServiceProfile } from "@/services/guestServiceProfile";

export function createGuestServiceProfileHandlers(expected: "web" | "native",
  authenticate: (request: Request) => Promise<{ userId: string } | null>) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, { status,
    headers: { "Cache-Control": "private, no-store", Vary: "Cookie, X-Kt-Guest-Service, Authorization" } });
  const cookie = { httpOnly: true, sameSite: "lax" as const, secure: process.env.NODE_ENV === "production", path: "/api" };
  async function guard(request: Request): Promise<{ error: NextResponse } | { transport: "web" | "ios" | "android" }> {
    const transport = operationalSearchTransport(request);
    if (!transport || (expected === "web" ? transport !== "web" : transport === "web") || request.headers.has("authorization")) {
      return { error: json({ error: "Guest access required." }, 403) } as const;
    }
    if (!checkRateLimit("guest-service-profile:" + expected + ":" + getClientIp(request), 20, 60_000).allowed)
      return { error: json({ error: "Too many requests." }, 429) } as const;
    if (await authenticate(request)) return { error: json({ error: "Guest access only." }, 409) } as const;
    return { transport } as const;
  }
  return {
    async GET(request: Request) {
      try {
        const result = await guard(request);
        if ("error" in result) return result.error;
        return json({ available: guestServiceProfileEnabled(), profile: await readGuestServiceProfile(request) });
      } catch { return json({ error: "Guest profile unavailable." }, 503); }
    },
    async POST(request: Request) {
      try {
        const result = await guard(request);
        if ("error" in result) return result.error;
        if (!guestServiceProfileEnabled()) return json({ error: "Guest profile not available." }, 404);
        const body = await readBoundedJsonBody(request, 512).catch(() => null);
        if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 1 ||
            !("keepGuestSearchHistory" in body) || body.keepGuestSearchHistory !== true)
          return json({ error: "Explicit request to keep guest search history required." }, 400);
        const { profile, token } = await createGuestServiceProfile(request, result.transport);
        const response = json({ profile, ...(expected === "native" ? { credential: token } : {}) });
        if (expected === "web") response.cookies.set(guestServiceProfileCookie, token, { ...cookie,
          maxAge: Math.max(0, Math.floor((+profile.expiresAt - Date.now()) / 1000)) });
        return response;
      } catch { return json({ error: "Guest profile unavailable." }, 503); }
    },
    async DELETE(request: Request) {
      try {
        const result = await guard(request);
        if ("error" in result) return result.error;
        await deleteGuestServiceProfile(request);
        const response = json({ success: true });
        if (expected === "web") response.cookies.set(guestServiceProfileCookie, "", { ...cookie, maxAge: 0 });
        return response;
      } catch { return json({ error: "Unable to reset guest profile." }, 503); }
    },
  };
}
