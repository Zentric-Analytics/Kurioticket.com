import type { Prisma } from "@/generated/prisma/client";
import { adminBehavioralDestinationKey, adminBehavioralRecordName, adminBehavioralRecordPurpose } from "./adminBehavioralActivity";
import type { ActivityRow } from "./adminIdentityJourney";
import type { PublicEnvironment } from "./stagingSafety";

export type AdminBehavioralHistoryScope = {
  policyId: string;
  from: Date;
  until: Date;
  destinationKeys: readonly string[];
};

function destinationCategory(key: unknown) {
  if (typeof key !== "string") return null;
  const [template, section, extra] = key.split("#");
  if (extra !== undefined || adminBehavioralDestinationKey(template, section) !== key) return null;
  return section === undefined ? "page_visit" : "section_visit";
}

export function adminBehavioralHistoryWhere(actorId: string, approval: AdminBehavioralHistoryScope, environment: PublicEnvironment,
  window: { gte?: Date; lt?: Date }, query: string): Prisma.AnalyticsEventWhereInput | null {
  if (!approval.policyId || !Number.isFinite(+approval.from) || !Number.isFinite(+approval.until)) return null;
  const from = window.gte && window.gte > approval.from ? window.gte : approval.from;
  const until = window.lt && window.lt < approval.until ? window.lt : approval.until;
  if (from >= until) return null;
  const q = query.toLowerCase();
  const destinations = (["page_visit", "section_visit"] as const).flatMap(category => {
    const label = category === "page_visit" ? "admin page visited" : "admin section opened";
    const keys = approval.destinationKeys.filter(key => destinationCategory(key) === category
      && (!q || label.includes(q) || key.toLowerCase().includes(q)));
    return keys.length ? [{ AND: [
      { metadata: { path: ["category"], equals: category } },
      { OR: keys.map(key => ({ metadata: { path: ["destinationKey"], equals: key } })) },
    ] }] : [];
  });
  return destinations.length ? {
    userId: actorId, visitorId: null, type: "PAGE_VIEW", name: adminBehavioralRecordName,
    createdAt: { gte: from, lt: until },
    AND: [
      { metadata: { path: ["environment"], equals: environment } },
      { metadata: { path: ["recordPurpose"], equals: adminBehavioralRecordPurpose } },
      { metadata: { path: ["interface"], equals: "admin" } },
      { metadata: { path: ["originalIdentity"], equals: "administrator" } },
      { metadata: { path: ["transport"], equals: "web" } },
      { metadata: { path: ["policyId"], equals: approval.policyId } },
      { OR: ["desktop_web", "mobile_web"].map(platform => ({ metadata: { path: ["platform"], equals: platform } })) },
      { OR: destinations },
    ],
  } : null;
}

export function toAdminBehavioralHistoryRow(row: { id: string; createdAt: Date; metadata: unknown }): ActivityRow | null {
  if (!row.metadata || typeof row.metadata !== "object" || Array.isArray(row.metadata)) return null;
  const { destinationKey, category, platform } = row.metadata as Record<string, unknown>;
  const approvedCategory = destinationCategory(destinationKey);
  if (typeof destinationKey !== "string" || !approvedCategory || category !== approvedCategory
    || (platform !== "desktop_web" && platform !== "mobile_web")) return null;
  return {
    id: "e-" + row.id,
    at: row.createdAt,
    stage: "ADMIN_NAVIGATION",
    label: approvedCategory === "page_visit" ? "Admin page visited" : "Admin section opened",
    detail: destinationKey,
    interface: "admin",
    originalIdentity: "administrator",
    pageView: {
      path: destinationKey, previousPath: null, href: null, transport: "web", interface: "admin",
      platform: platform === "desktop_web" ? "Desktop web" : "Mobile web",
    },
  };
}
