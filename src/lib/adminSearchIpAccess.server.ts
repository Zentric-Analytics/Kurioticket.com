import "server-only";

import { requireAdminApiSession, writeAdminAuditLog } from "@/lib/admin";
import { adminNetworkIpKinds, type AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import { findAdminNetworkIp } from "@/lib/adminNetworkIpRecords.server";
import { networkLocationTimestamp } from "@/lib/networkLocationObservation";
import { getOptionalPrisma } from "@/lib/prisma";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import { isSameOriginRequest } from "@/lib/visitor-identity";
import {
  parseAdminOperationalEnvironment,
  parseAdminOperationalId,
  type AdminOperationalResult,
} from "@/services/adminOperationalReadContract";

export function hasSearchIpInvestigationGrant(userId: string, enabled: string | undefined, userIds: string | undefined) {
  return enabled === "true" && userId.length > 0
    && (userIds ?? "").split(",").some(id => id.trim() === userId);
}

export async function getAdminNetworkIpInvestigator() {
  if (process.env.ADMIN_SEARCH_IP_REVEAL_ENABLED !== "true") return null;
  try {
    const auth = await requireAdminApiSession();
    if (auth.response) return null;
    const user = auth.session.user;
    return hasSearchIpInvestigationGrant(user.id, process.env.ADMIN_SEARCH_IP_REVEAL_ENABLED,
      process.env.ADMIN_SEARCH_IP_INVESTIGATOR_USER_IDS) ? user : null;
  } catch {
    return null;
  }
}

export const getSearchIpInvestigator = getAdminNetworkIpInvestigator;

function parseReference(kind: string, id: string, params: URLSearchParams): AdminOperationalResult<AdminNetworkIpReference> {
  const recordId = parseAdminOperationalId(id);
  if (recordId.status !== "ok") return recordId;
  const scope = adminNetworkIpKinds.find(value => value === kind);
  if (!scope) return { status: "invalid", issues: [{ field: "kind", message: "Invalid record type." }] };
  if ([...params.keys()].some(key => !["environment", "observedAt", "stage"].includes(key) || params.getAll(key).length !== 1)) {
    return { status: "invalid", issues: [{ field: "reference", message: "Invalid record reference." }] };
  }
  const suppliedAt = params.get("observedAt");
  const observedAt = networkLocationTimestamp(suppliedAt);
  if ((suppliedAt !== null || scope !== "search") && !observedAt) {
    return { status: "invalid", issues: [{ field: "observedAt", message: "A valid observation time is required." }] };
  }
  const stage = params.get("stage");
  const reference = { id: recordId.data, observedAt };
  if (scope === "package-stage" && (stage === "flight" || stage === "hotel" || stage === "car")) {
    return { status: "ok", data: { ...reference, kind: scope, stage } };
  }
  if (scope === "package-stage" || stage !== null) {
    return { status: "invalid", issues: [{ field: "stage", message: "Invalid Package stage." }] };
  }
  return { status: "ok", data: { ...reference, kind: scope } };
}

type NetworkIpDisclosure = { ipAddress: string; expiresAt?: string };

export async function revealAdminNetworkIp(request: Request, kind: string, id: string): Promise<AdminOperationalResult<NetworkIpDisclosure>> {
  if (request.method !== "POST" || !request.headers.has("origin") || !isSameOriginRequest(request)) return { status: "forbidden" };
  try {
    const investigator = await getAdminNetworkIpInvestigator();
    if (!investigator) return { status: "forbidden" };

    const params = new URL(request.url).searchParams;
    const record = parseReference(kind, id, params);
    if (record.status !== "ok") return record;
    const environment = getPublicEnvironment();
    const environmentOnly = new URLSearchParams();
    if (params.has("environment")) environmentOnly.set("environment", params.get("environment")!);
    const requested = parseAdminOperationalEnvironment(environmentOnly, environment);
    if (requested.status !== "ok") return requested;
    if (requested.data !== environment) return { status: "forbidden" };

    const database = getOptionalPrisma();
    if (!database) return { status: "unavailable" };
    const reference = record.data;
    return await database.$transaction<AdminOperationalResult<NetworkIpDisclosure>>(async tx => {
      const match = await findAdminNetworkIp(tx, { environment, reference, now: new Date() });
      if (!match || (match.expiresAt !== undefined && match.expiresAt <= Date.now())) return { status: "not_found" };
      const audited = await writeAdminAuditLog({
        adminUserId: investigator.id,
        adminEmail: investigator.email,
        action: reference.kind === "search" ? "SEARCH_NETWORK_IP_REVEALED" : "NETWORK_IP_REVEALED",
        targetType: match.targetType,
        targetId: reference.id,
        metadata: { environment, purpose: reference.kind === "search" ? "search-network-investigation" : "network-investigation",
          ...(match.observedAt ? { observedAt: match.observedAt } : {}),
          ...(reference.kind === "search" ? {} : { recordKind: reference.kind }),
          ...(reference.stage ? { stage: reference.stage } : {}) },
      }, tx);
      if (!audited) return { status: "unavailable" };
      if (match.expiresAt !== undefined && match.expiresAt <= Date.now()) {
        // Roll back the audit and suppress disclosure if the live row expired in flight.
        throw liveRevealExpired;
      }
      return { status: "ok", data: { ipAddress: match.ipAddress,
        ...(match.expiresAt !== undefined ? { expiresAt: new Date(match.expiresAt).toISOString() } : {}) } };
    });
  } catch (error) {
    return { status: error === liveRevealExpired ? "not_found" : "unavailable" };
  }
}

const liveRevealExpired = Symbol("live reveal expired");

export function revealAdminSearchIp(request: Request, id: string) {
  return revealAdminNetworkIp(request, "search", id);
}
