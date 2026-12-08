import { after, NextResponse } from "next/server";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { customerObservedPlatform, customerPageProvenance, optionalAnalyticsPurpose } from "@/lib/activityTrackingContract";
import { matchesInteractionSearch } from "@/lib/verifiedInteractionSearch";
import { z } from "zod";
import { getOptionalPrisma } from "@/lib/prisma";
import { readBoundedJsonBody } from "@/lib/bounded-json-body";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { isSameOriginRequest, isNativeVisitorRequest } from "@/lib/visitor-identity";
import { customerNativeSectionHost, customerWebSectionHost, isPageViewKey, pageViewInfo, pageViewCanLink, type PageViewKey } from "@/lib/pageViewCatalog";
import { getPublicEnvironment, withEnvironmentMetadata } from "@/lib/stagingSafety";
import { lockConsentedVisitor } from "@/services/visitorActivityIdentity";
import { consentedGuestAccessObservation } from "@/lib/guestAccessObservation";
import { pageViewDevicePlatform } from "@/lib/adminDevicePlatform";
import { recordNetworkLocationAvailability } from "@/lib/networkLocationDiagnostics";
import { getNetworkLocationEvidence, networkLocationCanEnrich, resolveNetworkLocation, type NetworkLocationEvidence } from "@/lib/networkLocationResolution";
import { adminNetworkIpRecordingEnabled } from "@/lib/adminNetworkIpRecording";
import { networkLocationForStorage, type StoredNetworkLocationObservation } from "@/lib/networkLocationObservation";
import { resolveObservedActivityIdentity } from "@/services/requestActivityIdentity";

export const runtime = "nodejs";
const schema = z.object({
  eventId: z.string().uuid(),
  pageKey: z.custom<PageViewKey>(isPageViewKey),
  previousPageKey: z.custom<PageViewKey>(isPageViewKey).optional(),
  requestId: z.string().uuid().optional(),
}).strict();
const json = (body: unknown, status = 202) => NextResponse.json(body, {
  status, headers: { "Cache-Control": "private, no-store" },
});

function guestPageLocationProviders() {
  return { allowIpinfo: process.env.ADMIN_ACCESS_IPINFO_ENABLED === "true" };
}

function enrichGuestPageLocation(
  db: PrismaClient, id: string, visitorId: string, platform: string, evidence: NetworkLocationEvidence,
  previous: StoredNetworkLocationObservation | null,
) {
  const providers = guestPageLocationProviders();
  if (!networkLocationCanEnrich(evidence, providers)) return;
  try {
    after(async () => {
      try {
        const eligible = await db.$transaction(tx => lockConsentedVisitor(tx, visitorId, null, { requireExclusiveLink: true }));
        if (!eligible) return;
        const location = networkLocationForStorage(await resolveNetworkLocation(evidence, providers), adminNetworkIpRecordingEnabled());
        if (!location?.resolvedAt) return;
        const updated = await db.$transaction(async tx => {
          if (!await lockConsentedVisitor(tx, visitorId, null, { requireExclusiveLink: true })) return 0;
          // Update just this occurrence and preserve a concurrent verified search link.
          return tx.$executeRaw`
            UPDATE "AnalyticsEvent"
            SET "metadata" = jsonb_set("metadata", '{guestAccess,networkLocation}', ${JSON.stringify(location)}::jsonb)
            WHERE "id" = ${id} AND "visitorId" = ${visitorId} AND "userId" IS NULL
              AND "type" = 'PAGE_VIEW' AND "name" = 'page_viewed'
              AND "metadata"->>'environment' = 'staging'
              AND "metadata" #> '{guestAccess,networkLocation}' = ${JSON.stringify(previous)}::jsonb
          `;
        });
        recordNetworkLocationAvailability("guest-page", platform, location, updated ? "observed" : "write-conflict");
      } catch {
        // Existing edge evidence and the accepted page event remain usable.
        recordNetworkLocationAvailability("guest-page", platform, null, "write-failed");
      }
    });
  } catch {
    // Skip deferred enrichment if the host does not supply an after context.
  }
}

/** Optional first-party navigation observations, never operational tracking.
 * Route names come from a closed catalogue. No URL parameters or user IDs.
 */
export async function POST(request: Request) {
  const observedAt = new Date();
  if (!isSameOriginRequest(request)) return json({ accepted: false }, 403);
  const limit = checkRateLimit("page-view:" + getClientIp(request), 90, 60_000);
  if (!limit.allowed) {
    const response = json({ accepted: false }, 429);
    response.headers.set("Retry-After", String(Math.max(1, Math.ceil((limit.resetAt - Date.now()) / 1000))));
    return response;
  }
  const parsed = schema.safeParse(await readBoundedJsonBody(request, 512).catch(() => null));
  if (!parsed.success) return json({ accepted: false }, 400);
  const page = pageViewInfo(parsed.data.pageKey);
  if (!page) return json({ accepted: false }, 400);
  const native = isNativeVisitorRequest(request);
  if (!(native ? page.nativePath : page.webPath)) return json({ accepted: false }, 400);
  const previousPage = pageViewInfo(parsed.data.previousPageKey);
  if (parsed.data.previousPageKey && !(native ? previousPage?.nativePath : previousPage?.webPath)) {
    return json({ accepted: false }, 400);
  }
  const getSectionHost = native ? customerNativeSectionHost : customerWebSectionHost;
  const sectionHost = getSectionHost(parsed.data.pageKey);
  if (sectionHost) {
    const previous = parsed.data.previousPageKey;
    if (!previous || previous === parsed.data.pageKey || (previous !== sectionHost && getSectionHost(previous) !== sectionHost)) {
      return json({ accepted: false }, 400);
    }
  }
  const identity = await resolveObservedActivityIdentity(request);
  const visitorId = identity.visitorId;
  if (!visitorId) return json({ accepted: false });
  const platform = customerObservedPlatform(request, native, identity.applicationSource);
  try {
    const db = getOptionalPrisma();
    if (!db) return json({ accepted: false }, 503);
    const { enrichment, ...accepted } = await db.$transaction(async tx => {
      // The existing visitor row lock serializes duplicate event IDs and
      // rechecks account ownership and consent against concurrent withdrawal.
      // Page readers require an exclusively linked Visitor for registered
      // events. Normal clients confirm the link before enabling capture.
      if (!await lockConsentedVisitor(tx, visitorId, identity.userId, { requireExclusiveLink: true })) {
        return { accepted: false, retryable: false };
      }
      // Match the existing expression index while keeping lookup scoped to the
      // authenticated Visitor and this deployment.
      const [existing] = await tx.$queryRaw<Array<{ id: string; userId: string | null; metadata: unknown }>>`
        SELECT "id", "userId", "metadata" FROM "AnalyticsEvent"
        WHERE "metadata"->>'eventId' = ${parsed.data.eventId}
          AND "visitorId" = ${visitorId} AND "type" = 'PAGE_VIEW'
          AND "metadata"->>'environment' = ${getPublicEnvironment()}
      `;
      const meta = existing?.metadata && typeof existing.metadata === "object" && !Array.isArray(existing.metadata)
        ? existing.metadata as Record<string, unknown> : null;
      // The same occurrence can never move to a new actor during sign-in.
      if (existing && (existing.userId !== identity.userId || meta?.pageKey !== parsed.data.pageKey
        || meta?.transport !== (native ? "native" : "web"))) return { accepted: false, retryable: false };
      let verifiedLink: { linkedJourneyId: string; linkedSearchHistoryId: string } | null = null;
      let linkPending = false;
      // Only an explicit, current search response/reference can link a product
      // results or details view. A support visit or guessed latest search cannot.
      if (parsed.data.requestId && page.product && pageViewCanLink(parsed.data.pageKey) && !meta?.linkedJourneyId) {
        const search = await tx.searchHistory.findUnique({
          where: { requestId: parsed.data.requestId.toLowerCase() },
          select: { id: true, visitorId: true, userId: true, type: true, query: true, createdAt: true },
        });
        if (!search) linkPending = true;
        else if (matchesInteractionSearch(search, identity, page.product, getPublicEnvironment(), new Date())) {
          const candidates = await tx.journeyEvent.findMany({
            where: { type: "SEARCH_COMPLETED", searchHistoryId: search.id,
              journey: { visitorId },
              metadata: { path: ["environment"], equals: getPublicEnvironment() } },
            select: { journeyId: true }, distinct: ["journeyId"], take: 2,
          });
          if (candidates.length === 1) verifiedLink = { linkedJourneyId: candidates[0].journeyId, linkedSearchHistoryId: search.id };
          linkPending = candidates.length === 0;
        }
      }
      if (existing) {
        if (verifiedLink) await tx.analyticsEvent.update({
          where: { id: existing.id },
          data: { metadata: { ...meta, ...verifiedLink } as Prisma.InputJsonValue },
        });
        return { accepted: true, retryable: linkPending };
      }
      // Optional device and network evidence use the same consented staging
      // event. Missing device headers do not invalidate trusted geography.
      const canRecordGuestAccess = !identity.userId && getPublicEnvironment() === "staging";
      const guestDevice = canRecordGuestAccess
        ? consentedGuestAccessObservation(request, platform, native ? "native" : "web") : undefined;
      const evidence = canRecordGuestAccess ? getNetworkLocationEvidence(request, observedAt) : null;
      const networkLocation = networkLocationForStorage(evidence?.observation, adminNetworkIpRecordingEnabled());
      const needsEnrichment = evidence && networkLocationCanEnrich(evidence, guestPageLocationProviders());
      const guestAccess = guestDevice || networkLocation || needsEnrichment
        ? { ...(guestDevice ?? { version: 1 }), networkLocation }
        : undefined;
      const event = await tx.analyticsEvent.create({ data: {
        type: "PAGE_VIEW", name: "page_viewed", userId: identity.userId, visitorId,
        metadata: withEnvironmentMetadata({
          recordPurpose: optionalAnalyticsPurpose,
          ...customerPageProvenance(identity.userId),
          eventId: parsed.data.eventId, pageKey: parsed.data.pageKey,
          ...(parsed.data.previousPageKey ? { previousPageKey: parsed.data.previousPageKey } : {}),
          transport: native ? "native" : "web", platform,
          ...(guestAccess ? { guestAccess } : {}),
          ...(page.product ? { product: page.product } : {}),
          ...(verifiedLink ?? {}),
        }) as Prisma.InputJsonValue,
      }, select: { id: true } });
      return { accepted: true, retryable: linkPending,
        enrichment: guestAccess && evidence && { id: event.id, evidence, networkLocation } };
    });
    if (enrichment) {
      const recordedPlatform = pageViewDevicePlatform(platform, native ? "native" : "web");
      recordNetworkLocationAvailability("guest-page", recordedPlatform, enrichment.networkLocation);
      enrichGuestPageLocation(db, enrichment.id, visitorId, recordedPlatform, enrichment.evidence, enrichment.networkLocation);
    }
    return json(accepted);
  } catch (error) {
    // The existing unique expression index also rejects collisions outside the
    // verified Visitor scope. Expose neither the other row nor its identity.
    if (error && typeof error === "object" && "code" in error && error.code === "P2002") {
      return json({ accepted: false, retryable: false }, 409);
    }
    return json({ accepted: false }, 503);
  }
}
