import { NextResponse } from "next/server";
import { z } from "zod";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { getOptionalPrisma } from "@/lib/prisma";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import { recordConfirmedPriceAlertActivity } from "@/services/priceAlertJourneyLinkService";
import { priceAlertOptionalActivityEnabled } from "@/services/priceAlertOptionalActivityMode";
import { resolveObservedActivityIdentity } from "@/services/requestActivityIdentity";
import { isPriceAlertMutationReceipt, priceAlertActions, priceAlertMutationResultReference } from "@/shared/priceAlertMutationProtocol";

export const runtime = "nodejs";

const payloadSchema = z.object({
  action: z.enum(priceAlertActions),
  mutationReceipt: z.string().refine(isPriceAlertMutationReceipt),
  eventId: z.string().uuid(),
  requestId: z.string().uuid(),
  resultId: z.string().refine(value => priceAlertMutationResultReference(value) !== undefined).optional(),
}).strict();

const json = (accepted: boolean, status = 202) => NextResponse.json({ accepted }, {
  status, headers: { "Cache-Control": "private, no-store" },
});

/** Reports an already-committed mutation. Never creates a price alert or
 * establishes consent, ownership, or platform from the body. */
export async function POST(request: Request) {
  if (!isSameOriginRequest(request)) return json(false, 403);
  if (!checkRateLimit("activity-price-alert:" + getClientIp(request), 40, 60_000).allowed) return json(false, 429);
  const parsed = payloadSchema.safeParse(await readBoundedJsonBody(request, 1024).catch(() => null));
  if (!parsed.success) return json(false, 400);
  if (!priceAlertOptionalActivityEnabled()) return json(false);

  try {
    const { userId, visitorId, accountSessionId } = await resolveObservedActivityIdentity(request, undefined, undefined, { includeAccountSession: true });
    if (!userId || !visitorId || !accountSessionId) return json(false);
    const db = getOptionalPrisma();
    if (!db) return json(false, 503);
    const { action, mutationReceipt, eventId, requestId, resultId } = parsed.data;
    return json(await recordConfirmedPriceAlertActivity(db, { userId, visitorId, accountSessionId }, {
      action, mutationReceipt: mutationReceipt.toLowerCase(), eventId: eventId.toLowerCase(), requestId: requestId.toLowerCase(), resultId,
    }));
  } catch {
    return json(false, 503);
  }
}
