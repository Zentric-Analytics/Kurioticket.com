import { viewerTodayStart } from "@/lib/adminLocalTime";
import { getOptionalPrisma } from "@/lib/prisma";
import { journeySourcePath } from "@/lib/search-journey";
import { getPublicEnvironment } from "@/lib/stagingSafety";
import type { Prisma } from "@/generated/prisma/client";
import { handoffAttributionGroupsSql, type HandoffAttributionGroup } from "./adminHandoffEvidence";

export const DEFAULT_ATTRIBUTION_DAYS = 1;
const maximumDays = 90;

type ReferralAttributionDatabase = {
  $queryRaw(query: Prisma.Sql): Promise<HandoffAttributionGroup[]>;
};

export type ReferralAttributionSummary = {
  dataAvailable: boolean;
  environment: "staging" | "production";
  window: { start: string; end: string; days: number };
  handoffs: { total: number; linkedToSearch: number; notLinkedToSearch: number };
  providers: Array<{
    provider: string;
    product: "flight" | "hotel" | "car";
    handoffs: number;
  }>;
  sourcePages: Array<{ sourcePage: string; handoffs: number }>;
};

export function parseAttributionDays(value: string | null): number | null {
  if (value === null) return DEFAULT_ATTRIBUTION_DAYS;
  if (!/^[1-9]\d*$/.test(value)) return null;
  const days = Number(value);
  return days <= maximumDays ? days : null;
}

function summarizeGroups(groups: HandoffAttributionGroup[]) {
  let total = 0;
  let linkedToSearch = 0;
  const providers = new Map<string, { provider: string; product: "flight" | "hotel" | "car"; handoffs: number }>();
  const sourcePages = new Map<string, number>();

  for (const group of groups) {
    const count = Number(group.total);
    const linked = Number(group.linkedToSearch);
    if (!Number.isSafeInteger(count) || count <= 0 || !Number.isSafeInteger(linked) || linked < 0 || linked > count) {
      throw new Error("Invalid verified handoff counts");
    }
    total += count;
    linkedToSearch += linked;
    const product = group.type === "FLIGHT" ? "flight" : group.type === "HOTEL" ? "hotel" : "car";
    const provider = group.provider.trim().slice(0, 100) || "Unknown provider";
    const providerKey = `${provider}\u0000${product}`;
    const existingProvider = providers.get(providerKey);
    if (existingProvider) existingProvider.handoffs += count;
    else providers.set(providerKey, { provider, product, handoffs: count });

    const sourcePage = group.sourcePage === "unknown" || group.sourcePage === "/unknown"
      ? "unknown" : journeySourcePath(group.sourcePage) ?? "unknown";
    sourcePages.set(sourcePage, (sourcePages.get(sourcePage) ?? 0) + count);
  }
  if (!Number.isSafeInteger(total)) throw new Error("Invalid total handoff count");

  return {
    handoffs: { total, linkedToSearch, notLinkedToSearch: total - linkedToSearch },
    providers: [...providers.values()].sort((left, right) =>
      right.handoffs - left.handoffs || left.provider.localeCompare(right.provider) || left.product.localeCompare(right.product)),
    sourcePages: [...sourcePages.entries()]
      .map(([sourcePage, handoffs]) => ({ sourcePage, handoffs }))
      .sort((left, right) => right.handoffs - left.handoffs || left.sourcePage.localeCompare(right.sourcePage)),
  };
}

function emptySummary(
  days: number,
  environment: ReferralAttributionSummary["environment"],
  start: Date,
  end: Date,
): ReferralAttributionSummary {
  return {
    dataAvailable: false,
    environment,
    window: { start: start.toISOString(), end: end.toISOString(), days },
    handoffs: { total: 0, linkedToSearch: 0, notLinkedToSearch: 0 },
    providers: [],
    sourcePages: [],
  };
}

/**
 * Reports verified provider handoffs, not bookings. A provider-controlled
 * confirmation is handled separately, so this API never infers a conversion.
 */
export function createReferralAttributionService(
  getDatabase: () => ReferralAttributionDatabase | null,
  now: () => Date = () => new Date(),
) {
  async function getSummary(
    days: number,
    environment: ReferralAttributionSummary["environment"],
    period: "today" | "rolling" = "rolling",
    timeZone = "UTC",
    windowEnd?: Date,
  ): Promise<ReferralAttributionSummary> {
    const end = windowEnd ?? now();
    const start = period === "today"
      ? new Date(viewerTodayStart(end, timeZone))
      : new Date(end.getTime() - days * 86_400_000);
    const unavailable = emptySummary(days, environment, start, end);
    const db = getDatabase();
    if (!db) return unavailable;
    try {
      const groups = await db.$queryRaw(handoffAttributionGroupsSql({
        environment, from: start.toISOString(), to: end.toISOString(), product: null, provider: null,
      }));

      return {
        dataAvailable: true,
        environment,
        window: { start: start.toISOString(), end: end.toISOString(), days },
        ...summarizeGroups(groups),
      };
    } catch {
      console.warn("[referral-attribution]", { outcome: "query_unavailable" });
      return unavailable;
    }
  }

  return { getSummary };
}

export const { getSummary: getReferralAttributionSummary } = createReferralAttributionService(
  getOptionalPrisma,
);

export function currentReferralAttributionEnvironment() {
  return getPublicEnvironment();
}
