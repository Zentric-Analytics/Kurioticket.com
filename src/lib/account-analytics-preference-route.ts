import { NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { checkRateLimit } from "@/lib/rate-limit";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import type { readAccountAnalyticsPreference, setAccountAnalyticsPreference } from "@/services/accountAnalyticsPreferenceService";

type AccountConsentService = {
  readAccountAnalyticsPreference: typeof readAccountAnalyticsPreference;
  setAccountAnalyticsPreference: typeof setAccountAnalyticsPreference;
};

const input = z.object({
  accountId: z.string().min(1).max(128),
  revision: z.number().int().min(0).max(2147483646),
  choice: z.enum(["granted", "declined"]),
}).strict();

export function createAccountAnalyticsPreferenceHandlers(
  authenticate: (request: Request) => Promise<{userId: string} | null>,
  { readAccountAnalyticsPreference, setAccountAnalyticsPreference }: AccountConsentService,
) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, {
    status, headers: { "Cache-Control": "private, no-store", Vary: "Cookie, Authorization" },
  });
  async function GET(request: Request) {
    if (!isSameOriginRequest(request)) return json({ error: "Invalid request origin." }, 403);
    try {
      const account = await authenticate(request);
      if (!account) return json({ error: "Authentication required." }, 401);
      const preference = await readAccountAnalyticsPreference(account.userId);
      return preference ? json(preference) : json({ error: "Account not available." }, 404);
    } catch { return json({ error: "Consent preference unavailable." }, 503); }
  }
  async function PUT(request: Request) {
    if (!isSameOriginRequest(request)) return json({ error: "Invalid request origin." }, 403);
    try {
      const account = await authenticate(request);
      if (!account) return json({ error: "Authentication required." }, 401);
      const parsed = input.safeParse(await readBoundedJsonBody(request, 2048).catch(() => null));
      if (!parsed.success) return json({ error: "A current account consent decision is required." }, 400);
      if (parsed.data.accountId !== account.userId) return json({ error: "Account changed." }, 409);
      if (!checkRateLimit("account-analytics-consent:" + account.userId, 20, 60_000).allowed) return json({ error: "Too many requests." }, 429);
      const result = await setAccountAnalyticsPreference(account.userId, parsed.data.revision, parsed.data.choice);
      if (result.status === "not_found") return json({ error: "Account not available." }, 404);
      return json(result.preference, result.status === "conflict" ? 409 : 200);
    } catch { return json({ error: "Consent preference unavailable." }, 503); }
  }
  return { GET, PUT };
}
