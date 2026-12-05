import { NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import type { recordGuestAnalyticsObservation } from "@/services/guestAnalyticsObservationService";

const schema = z.object({ choice: z.enum(["granted", "declined"]) }).strict();

export function createGuestAnalyticsObservationHandler(
  authenticate: (request: Request) => Promise<{ userId: string } | null>,
  recordObservation: typeof recordGuestAnalyticsObservation,
) {
  return async function POST(request: Request) {
    const json = (body: unknown, status = 200) => NextResponse.json(body, {
      status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization, X-Kt-Search-Session" },
    });
    if (!isSameOriginRequest(request)) return json({ error: "Invalid request origin." }, 403);
    if (!checkRateLimit("guest-consent-observation:" + getClientIp(request), 20, 60_000).allowed) return json({ error: "Too many requests." }, 429);
    try {
      if (request.headers.has("authorization") || await authenticate(request)) return json({ recorded: false });
      const input = schema.safeParse(await readBoundedJsonBody(request, 1024).catch(() => null));
      if (!input.success) return json({ error: "Invalid privacy choice." }, 400);
      return json({ recorded: await recordObservation(request, input.data.choice) });
    } catch { return json({ recorded: false }); }
  };
}
