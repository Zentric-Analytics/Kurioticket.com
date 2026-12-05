import { productionSandboxHost } from "@/lib/productionSandboxPolicy";
import { isProviderHotelResult } from "@/services/travel/hotelInventorySource";
import { after, NextResponse } from "next/server";
import { getFlightHandoffFromCache, getHotelHandoffFromCache } from "@/lib/searchCache";
import { getHotelPriceDetails } from "@/lib/hotels/hotelResultAvailability";
import type { NormalizedHotelResult } from "@/lib/types";
import { isStagingEnvironment } from "@/lib/stagingSafety";
import type { NormalizedFlightResult } from "@/lib/types";
import type { FlightHandoff } from "@/services/travel/flightHandoff";
import { revalidateFlightRedirectHandoff } from "@/services/travel/flightRedirectHandoff";
import { sandboxBookingUrl } from "@/services/travel/kayakSandboxPublic";
import { getHotelHandoffResult } from "@/services/travel/providerResultCache";
import { prepareProviderHandoffEvidence, recordProviderHandoffActivity, type ProviderHandoffActivity } from "@/services/providerHandoffActivity";
import { handoffTrackingId } from "@/services/providerHandoffStore";
import { kayakHotelSnapshot, readHotelHandoffSearchEvidence } from "@/services/travel/hotelOperationalBinding";

export function previewAllowsKayakSandboxHandoff(
  body: { id?: string; type?: "flight" | "hotel" },
  target?: (NormalizedFlightResult | NormalizedHotelResult) | null,
) {
  if (!((body.type === "flight" || body.type === "hotel") && body.id?.startsWith("kayak-sandbox:"))) return false;
  return target === undefined || target?.provider === "KAYAK sandbox";
}

export async function POST(request: Request) {
  const requestedAt = Date.now();
  if (productionSandboxHost() && process.env.DUFFEL_API_KEY?.startsWith("duffel_test_")) return NextResponse.json({error:"Sandbox inventory is display-only."},{status:403});
  const staging = isStagingEnvironment();
  const body = await request.json().catch(() => ({})) as {
    id?: string; type?: "flight" | "hotel"; sourcePage?: unknown; requestId?: unknown; operationalRequestId?: unknown; handoffId?: unknown;
    correlationProof?: unknown; resultHandoffAuthorization?: unknown;
  };
  if (productionSandboxHost() && typeof body?.id === "string" && body.id.startsWith("kayak-sandbox:")) return NextResponse.json({error:"Sandbox inventory is display-only."},{status:403});
  if (staging && (typeof body?.id !== "string" || !previewAllowsKayakSandboxHandoff(body))) {
    return NextResponse.json(
      { error: "Provider checkout is disabled in Preview." },
      { status: 403 },
    );
  }
  if (!body || typeof body.id !== "string" || !body.id || (body.type !== "flight" && body.type !== "hotel")) {
    return NextResponse.json({ error: "Redirect target is required." }, { status: 400 });
  }
  const cachedFlight = body.type === "flight" ? await getFlightHandoffFromCache(body.id) : null;
  const cachedHotel: Awaited<ReturnType<typeof getHotelHandoffResult>> = body.type === "hotel"
    ? getHotelHandoffFromCache(body.id) ?? await getHotelHandoffResult(body.id) : null;
  let target = body.type === "flight"
    ? cachedFlight?.flight
    : cachedHotel?.hotel;
  if (!target || target.id !== body.id) {
    return NextResponse.json(
      { error: "This partner link expired. Please search again for current prices." },
      { status: 404 },
    );
  }

  if (staging && !previewAllowsKayakSandboxHandoff(body, target as NormalizedFlightResult)) {
    return NextResponse.json(
      { error: "Provider checkout is disabled in Preview." },
      { status: 403 },
    );
  }

  let verifiedFlightHandoff: FlightHandoff | null = null;
  if (body.type === "flight") {
    const cachedFlight = target as NormalizedFlightResult;
    const verified = await revalidateFlightRedirectHandoff({ cachedOffer: cachedFlight });
    if (verified.status === "changed") {
      return NextResponse.json(
        {
          code: "offer_changed",
          error: "The provider updated this offer. Review the current details before continuing.",
        },
        { status: 409 },
      );
    }
    if (verified.status !== "ready") {
      return NextResponse.json(
        { error: "Booking link currently unavailable." },
        { status: 409 },
      );
    }
    verifiedFlightHandoff = verified.handoff;
    target = verified.offer;
  }

  const hotelTarget = body.type === "hotel" ? (target as NormalizedHotelResult) : null;
  const hotelPriceDetails = hotelTarget ? getHotelPriceDetails(hotelTarget) : null;

  if (hotelTarget && !isProviderHotelResult(hotelTarget)) {
    return NextResponse.json(
      {
        error:
          "This hotel result does not include a supported external provider link.",
      },
      { status: 409 },
    );
  }

  if (hotelTarget && (!hotelPriceDetails || hotelTarget.inventoryKind === "discovery")) {
    return NextResponse.json(
      { error: "A live booking quote is not available for this hotel." },
      { status: 409 },
    );
  }

  if (body.type !== "flight" && !target.partnerRedirectUrl && !target.bookingUrl) {
    return NextResponse.json(
      {
        error: "No external provider link is available for this result right now. Please choose another flight option.",
      },
      { status: 409 },
    );
  }

  const providerUrl = hotelTarget?.provider === "KAYAK sandbox"
    ? sandboxBookingUrl(target.partnerRedirectUrl || target.bookingUrl || "")
    : target.partnerRedirectUrl || target.bookingUrl;
  if (body.type === "hotel" && !providerUrl)
    return NextResponse.json({ error: "Booking link currently unavailable." }, { status: 409 });
  const url = body.type === "flight"
    ? verifiedFlightHandoff!.url
    : new URL(providerUrl!);
  if (!["http:", "https:"].includes(url.protocol)) {
    return NextResponse.json({ error: "Unsafe redirect target." }, { status: 400 });
  }

  const route =
    body.type === "flight" && "originAirport" in target
      ? `${target.originAirport}-${target.destinationAirport}`
      : "location" in target
        ? target.location
        : undefined;

  const provider = body.type === "flight" ? verifiedFlightHandoff!.providerName : target.provider;
  const price = "price" in target ? target.price : hotelPriceDetails?.totalPrice;
  const currency = "price" in target ? target.currency : hotelPriceDetails?.currency;

  const operationalHotelSnapshotId = staging && hotelTarget?.id === body.id ? kayakHotelSnapshot(hotelTarget) : undefined;
  // If the cache ever returns a different hotel ID, do not trust caller-side
  // correlation in its place. Keep the existing redirect behavior independent.
  const mayUseClientReference = !operationalHotelSnapshotId && (!hotelTarget || hotelTarget.id === body.id);
  const activity: ProviderHandoffActivity = {
    type: body.type, provider, route, price, currency,
    destinationUrl: url.toString(), resultId: body.id,
    sourcePage: typeof body.sourcePage === "string" ? body.sourcePage : undefined,
    requestId: operationalHotelSnapshotId || mayUseClientReference ? handoffTrackingId(body.requestId) : undefined,
    // Scoped hotel inventory must not fall back to a caller-supplied reference.
    operationalRequestId: mayUseClientReference ? handoffTrackingId(body.operationalRequestId) : undefined,
    ...(operationalHotelSnapshotId ? { operationalHotelSnapshotId } : {}),
    handoffId: handoffTrackingId(body.handoffId),
  };
  // Capture the private binding before marking acceptance for deferred recording.
  // A lookup failure leaves the verified provider URL available.
  const certifiedHotel = operationalHotelSnapshotId ? cachedHotel?.authorization : undefined;
  const hotelEvidence = certifiedHotel ? { binding: certifiedHotel.binding, expiresAt: certifiedHotel.legacyExpiresAt }
    : operationalHotelSnapshotId && hotelTarget
      ? await readHotelHandoffSearchEvidence(hotelTarget, requestedAt).catch(() => undefined) : undefined;
  const acceptedAt = Date.now();
  const binding = cachedFlight?.binding ?? hotelEvidence?.binding;
  const selected = cachedFlight?.generation ? cachedFlight : cachedHotel;
  // Flight revalidation can shorten validity. The accepted decision cannot
  // extend either the selected cache row or the supplier's current deadline.
  const supplierExpiry = body.type === "flight" ? (target as NormalizedFlightResult).providerExpiresAt : undefined;
  const evidence = prepareProviderHandoffEvidence(request, activity, {
    binding, proof: body.correlationProof, references: [body.requestId, body.operationalRequestId], requestedAt, acceptedAt,
    resultHandoffAuthorization: body.resultHandoffAuthorization,
    authorizationScope: cachedFlight?.authorizationScope ?? (certifiedHotel ? "search" : undefined),
    ...(hotelEvidence ? { authorizationExpiresAt: hotelEvidence.expiresAt } : {}),
    ...(selected ? { selection: { resultId: body.id,
      expiresAt: Math.min(selected.expiresAt, supplierExpiry ?? Number.POSITIVE_INFINITY), generation: selected.generation } } : {}),
  });
  after(() => recordProviderHandoffActivity(request, activity, undefined, evidence).then(() => undefined));

  return NextResponse.json({ url: url.toString() });
}
