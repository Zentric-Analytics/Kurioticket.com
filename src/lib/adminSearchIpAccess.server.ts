import { requireAdminApiSession, writeAdminAuditLog } from "@/lib/admin";
import { publicVisitorIp } from "@/lib/geo/ipinfo";
import { getOptionalPrisma } from "@/lib/prisma";
import { recordedSearchNetwork } from "@/lib/searchNetworkObservation";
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

export async function getSearchIpInvestigator() {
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

export async function revealAdminSearchIp(request: Request, id: string): Promise<AdminOperationalResult<{ ipAddress: string }>> {
  if (!request.headers.has("origin") || !isSameOriginRequest(request)) return { status: "forbidden" };
  try {
    const investigator = await getSearchIpInvestigator();
    if (!investigator) return { status: "forbidden" };

    const recordId = parseAdminOperationalId(id);
    if (recordId.status !== "ok") return recordId;
    const environment = getPublicEnvironment();
    const requested = parseAdminOperationalEnvironment(new URL(request.url).searchParams, environment);
    if (requested.status !== "ok") return requested;
    if (requested.data !== environment) return { status: "forbidden" };

    const database = getOptionalPrisma();
    if (!database) return { status: "unavailable" };
    const search = await database.searchHistory.findFirst({
      where: { id: recordId.data, query: { path: ["environment"], equals: environment } },
      select: { query: true },
    });
    const ipAddress = search && publicVisitorIp(recordedSearchNetwork(search.query).ipAddress);
    if (!ipAddress) return { status: "not_found" };

    const audited = await writeAdminAuditLog({
      adminUserId: investigator.id,
      adminEmail: investigator.email,
      action: "SEARCH_NETWORK_IP_REVEALED",
      targetType: "SearchHistory",
      targetId: recordId.data,
      metadata: { environment, purpose: "search-network-investigation" },
    });
    return audited ? { status: "ok", data: { ipAddress } } : { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}
