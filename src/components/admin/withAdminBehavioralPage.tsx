import type { ReactNode } from "react";
import { adminBehavioralDestinationKey } from "@/lib/adminBehavioralActivity";
import { getAdminBehavioralCollectionScope } from "@/services/adminBehavioralPolicy";
import { AdminBehavioralPageReady } from "./AdminBehavioralObserver";

type Values = Record<string, string | string[] | undefined>;

function confirmedSection(template: string, params: Values, query: Values) {
  // Read the same closed view values as the rendered workspaces. Filters,
  // search terms, record identifiers and contextual return links are omitted.
  let section: string | undefined;
  let explicitSection = false;
  if (template === "/admin/providers") {
    section = query.view === "attribution" ? "referral-attribution" : "health";
    explicitSection = section === "referral-attribution";
  } else if (template === "/admin/redirects") {
    // Only the exact rendered view is an approved section. Never record filters,
    // cursor values, record identifiers or the query string itself.
    if (query.view === "unlinked") {
      section = "unlinked-handoffs";
      explicitSection = true;
    }
  } else if (template === "/admin/users") {
    const tab = query.tab ?? query.identity;
    section = tab === "REGISTERED" ? "registered" : tab === "GUEST" ? "guests" : "all";
    explicitSection = section !== "all";
  } else if (template === "/admin/users/devices" || template === "/admin/users/pages"
    || template === "/admin/users/[kind]/[id]/activity/all") {
    section = typeof query.tab === "string" ? query.tab : "all";
    explicitSection = section !== "all";
  } else if (template === "/admin/support") {
    const statuses = { OPEN: "open", WAITING_ON_TEAM: "awaiting-team", WAITING_ON_USER: "awaiting-customer",
      RESOLVED: "resolved", CLOSED: "closed" } as const;
    const status = query.status;
    section = typeof status === "string" && Object.hasOwn(statuses, status) ? statuses[status as keyof typeof statuses] : "all-tickets";
    explicitSection = section !== "all-tickets";
  } else if (template.startsWith("/admin/content/homepage/[section]")) {
    section = typeof params.section === "string" ? params.section : undefined;
    explicitSection = true;
  }
  return section && adminBehavioralDestinationKey(template, section) ? { section, explicitSection } : {};
}

/** Await the route itself before mounting its client commit marker. Redirects,
 * thrown errors and notFound responses never produce a marker. */
export function withAdminBehavioralPage<Args extends unknown[]>(
  routeTemplate: string,
  Page: (...args: Args) => ReactNode | Promise<ReactNode>,
) {
  return async function AdminBehavioralPage(...args: Args) {
    const content = await Page(...args);
    const props = args[0] && typeof args[0] === "object" ? args[0] : {};
    if (content == null || ("embedded" in props && props.embedded === true)) return content;
    const scope = await getAdminBehavioralCollectionScope();
    if (!scope || !scope.destinationKeys.some(key => key === routeTemplate || key.startsWith(`${routeTemplate}#`))) return content;

    const params: Values = "params" in props ? await props.params as Values : {};
    const path = routeTemplate.split("/").map(segment => {
      if (!segment.startsWith("[") || !segment.endsWith("]")) return segment;
      const value = params[segment.slice(1, -1)];
      return typeof value === "string" && value.length ? encodeURIComponent(value) : "";
    }).join("/");
    if (path.endsWith("/") || path.includes("//")) return content;
    const query: Values = "searchParams" in props ? (await props.searchParams as Values | undefined) ?? {} : {};
    return <>{content}<AdminBehavioralPageReady routeTemplate={routeTemplate} path={path}
      verifyCategory={routeTemplate === "/admin/users/[kind]/[id]/activity/all"} {...confirmedSection(routeTemplate, params, query)} /></>;
  };
}
