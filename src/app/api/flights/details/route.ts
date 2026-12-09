import { NextResponse } from "next/server";
import { getMobileSession } from "@/lib/mobile-auth";
import { operationalSearchTransport, readOperationalSearchSession } from "@/lib/operationalSearchSession";
import { resultHandoffAuthorizationHeader } from "@/lib/resultHandoffAuthorizationWire";
import { resolveOptionalWebApiSession } from "@/lib/web-api-auth";
import {
  getFlightDetailsCacheContext,
} from "@/lib/searchCache";
import {
  buildProviderAwareFlightDetails,
} from "@/services/travel/standaloneFlightDetails";
import {
  canIssueResultHandoffAuthorization,
  issueResultHandoffAuthorization,
  verifyResultHandoffAuthorization,
} from "@/services/resultHandoffAuthorization";

type CachedFlightDetails = NonNullable<Awaited<ReturnType<typeof getFlightDetailsCacheContext>>>;

async function flightDetailsAuthorization(request: Request, cached: CachedFlightDetails) {
  const binding = cached.binding;
  if (!binding || cached.flight.provider.trim().toLowerCase() !== "duffel"
    || !cached.authorizations.has(cached.flight.id) || !await canIssueResultHandoffAuthorization(request)) return;
  const transport = operationalSearchTransport(request);
  if (!transport || binding.transport !== transport) return;
  const proof = request.headers.get(resultHandoffAuthorizationHeader) ?? undefined;
  // A guest must present the existing authorization even while their signed
  // operational session is live. Details lookup alone confers no authority.
  if (!binding.userId && proof === undefined) return;
  return {
    verifyParents: async (parentIds: readonly string[]) => {
      const authorized = new Set<string>();
      let userId: string | null;
      let trustedTransport: "ios" | "android" | undefined;
      try {
        if (transport === "web") userId = (await resolveOptionalWebApiSession())?.userId ?? null;
        else {
          const account = await getMobileSession(request);
          userId = account?.user.status === "ACTIVE" ? account.user.id : null;
          if (account?.platform === "ios" || account?.platform === "android") trustedTransport = account.platform;
        }
      } catch {
        return authorized;
      }
      const now = Date.now();
      const session = readOperationalSearchSession(request, now);
      for (const parentId of parentIds) {
        const parent = cached.authorizations.get(parentId);
        if (parent && "verified" in verifyResultHandoffAuthorization({
          request, binding, scope: parent.scope, proof, resultExpiresAt: parent.expiresAt,
          userId, session, references: [], trustedTransport, allowAccountRecovery: true, now,
        })) authorized.add(parentId);
      }
      return authorized;
    },
    issue: (scope: string, expiresAt: number) => issueResultHandoffAuthorization(binding, scope, expiresAt, request),
  };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const rawId = searchParams.get("id");
  if (!rawId) return NextResponse.json({ error: "Flight id is required." }, { status: 400 });

  // Prefer the exact opaque ID.  A provider may legitimately supply percent
  // escapes in its identifier. Dynamic route segments can also retain their
  // own escaping, however, so retry once with that route layer decoded.
  const decodedId = safelyDecodeResultId(rawId);
  const cached = await getFlightDetailsCacheContext(rawId)
    ?? (decodedId === rawId ? null : await getFlightDetailsCacheContext(decodedId));
  if (!cached) {
    return NextResponse.json(
      { error: "This flight quote is no longer available. Please search again for current prices." },
      { status: 404 },
    );
  }
  const search = cached.search;
  if (!search) {
    return NextResponse.json(
      { status: "unavailable", error: "This flight search context is no longer available. Please search again." },
      { status: 409 },
    );
  }
  const details = await buildProviderAwareFlightDetails({
    cachedSelected: cached.flight,
    cachedAlternatives: cached.compatibleFlights,
    search,
    handoffSearchBinding: cached.binding,
    cachedGenerations: cached.generations,
    savedDetailsParents: cached.savedDetailsParents,
    resultAuthorization: await flightDetailsAuthorization(request, cached),
  });
  return NextResponse.json(details, {
    status: details.status === "available" ? 200 : 409,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function safelyDecodeResultId(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
