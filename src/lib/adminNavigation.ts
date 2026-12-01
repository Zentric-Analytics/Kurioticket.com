import type React from "react";
import { activityJourneyReturnHref } from "./adminActivityJourneyNavigation";

import {
  Activity,
  BookOpen,
  Bot,
  Car,
  ClipboardList,
  FileText,
  Headphones,
  Hotel,
  LayoutDashboard,
  LockKeyhole,
  Mail,
  Search,
  Settings,
  MonitorSmartphone,
  Users,
  UserCheck,
} from "lucide-react";

export type AdminRole = "ADMIN" | "SUPPORT" | "USER";

export type AdminNavDefinition = {
  href: string;
  /** Optional parent destination used to render secondary navigation. */
  parentHref?: string;
  label: string;
  icon: React.ComponentType<{ className?: string; size?: number }>;
  roles: AdminRole[];
  section: "operations" | "readiness" | "content" | "controls";
  description: string;
};

export const adminNavigationGroups = [
  { label: "Operations", hrefs: ["/admin", "/admin/users", "/admin/searches/activity", "/admin/confirmed-trips", "/admin/support"] },
  { label: "Provider readiness", hrefs: ["/admin/provider-management"] },
  { label: "Website content", hrefs: ["/admin/content"] },
  { label: "System & security", hrefs: ["/admin/system", "/admin/platform-health", "/admin/settings"] },
] as const;

export const adminNavigation: AdminNavDefinition[] = [
  { href: "/admin/provider-management", label: "Provider Management", icon: Activity, roles: ["ADMIN"], section: "readiness", description: "Control display-only sandbox inventory across the production platform." },
  { href: "/admin", label: "Overview", icon: LayoutDashboard, roles: ["ADMIN"], section: "operations", description: "Operations dashboard and platform health." },
  { href: "/admin/users", label: "Users", icon: Users, roles: ["ADMIN"], section: "operations", description: "Manage customer accounts, roles and status." },
  { href: "/admin/users/online", parentHref: "/admin/users", label: "Online Users", icon: Activity, roles: ["ADMIN"], section: "operations", description: "Review verified current account and guest presence across platforms." },
  { href: "/admin/users/devices", parentHref: "/admin/users", label: "Device & Access", icon: MonitorSmartphone, roles: ["ADMIN"], section: "operations", description: "Find registered users and their recorded device sessions." },
  { href: "/admin/users/pages", parentHref: "/admin/users", label: "Pages Visited", icon: FileText, roles: ["ADMIN"], section: "operations", description: "Find registered users and consented guests with recorded page visits." },
  { href: "/admin/users/bots", parentHref: "/admin/users", label: "Bot Management", icon: Bot, roles: ["ADMIN"], section: "operations", description: "Review recorded bot identities and requests." },
  { href: "/admin/providers", parentHref: "/admin/provider-management", label: "Provider Health", icon: Activity, roles: ["ADMIN"], section: "readiness", description: "Monitor configuration and health across providers." },
  { href: "/admin/searches/activity", label: "Search Activity", icon: Search, roles: ["ADMIN"], section: "operations", description: "Review platform-wide search records, outcomes, and diagnostics." },
  { href: "/admin/redirects", parentHref: "/admin/searches/activity", label: "Provider Handoffs", icon: ClipboardList, roles: ["ADMIN"], section: "operations", description: "Investigate verified outbound provider handoffs." },
  { href: "/admin/redirects?view=unlinked", parentHref: "/admin/redirects", label: "Unlinked Handoffs", icon: ClipboardList, roles: ["ADMIN"], section: "operations", description: "Review handoffs without a verified search correlation." },
  { href: "/admin/providers?view=attribution", parentHref: "/admin/searches/activity", label: "Referral Attribution", icon: Activity, roles: ["ADMIN"], section: "operations", description: "Review provider referral-attribution reporting." },
  { href: "/admin/confirmed-trips", label: "Trips", icon: ClipboardList, roles: ["ADMIN"], section: "operations", description: "Monitor provider-confirmed trips and their flight-status readiness." },
  { href: "/admin/confirmed-trips/monitoring", parentHref: "/admin/confirmed-trips", label: "Trip Monitoring", icon: Activity, roles: ["ADMIN"], section: "operations", description: "Monitor trusted trip confirmations, provider deliveries and flight-status snapshots." },
  { href: "/admin/content", label: "Content", icon: FileText, roles: ["ADMIN"], section: "content", description: "Review admin-managed site content." },
  { href: "/admin/content/homepage/destinations", parentHref: "/admin/content", label: "Homepage Destinations", icon: FileText, roles: ["ADMIN"], section: "content", description: "Manage published homepage destination content." },
  { href: "/admin/homepage-fares", parentHref: "/admin/content", label: "Homepage Fares", icon: Activity, roles: ["ADMIN"], section: "content", description: "Monitor and refresh provider-backed homepage fare readiness." },
  { href: "/admin/content/homepage/flight-routes", parentHref: "/admin/content", label: "Flight Routes", icon: FileText, roles: ["ADMIN"], section: "content", description: "Manage published homepage flight routes." },
  { href: "/admin/content/homepage/hotel-destinations", parentHref: "/admin/content", label: "Hotel Destinations", icon: Hotel, roles: ["ADMIN"], section: "content", description: "Manage homepage hotel destinations." },
  { href: "/admin/content/faqs", parentHref: "/admin/content", label: "FAQs", icon: BookOpen, roles: ["ADMIN"], section: "content", description: "Manage published frequently asked questions." },
  { href: "/admin/hotels", parentHref: "/admin/provider-management", label: "Hotels", icon: Hotel, roles: ["ADMIN"], section: "readiness", description: "Review hotel administration readiness." },
  { href: "/admin/cars", parentHref: "/admin/provider-management", label: "Cars", icon: Car, roles: ["ADMIN"], section: "readiness", description: "Review car administration readiness." },
  { href: "/admin/support", label: "Support", icon: Headphones, roles: ["ADMIN"], section: "operations", description: "Review tickets and respond to customers." },
  { href: "/admin/account-deletions", parentHref: "/admin/support", label: "Deletion Requests", icon: ClipboardList, roles: ["ADMIN"], section: "operations", description: "Review account deletion request lifecycles." },
  { href: "/admin/logs", parentHref: "/admin/system", label: "Audit Logs", icon: BookOpen, roles: ["ADMIN"], section: "controls", description: "Review administrative and security-sensitive actions." },
  { href: "/admin/system", label: "System", icon: LockKeyhole, roles: ["ADMIN"], section: "controls", description: "Review safe runtime health and deployment configuration status." },
  { href: "/admin/platform-health", label: "Platforms", icon: MonitorSmartphone, roles: ["ADMIN"], section: "controls", description: "Platform Health, platform checks, mobile app distribution and operational diagnostics." },
  { href: "/admin/system/cms-health", parentHref: "/admin/system", label: "CMS Health", icon: FileText, roles: ["ADMIN"], section: "controls", description: "Monitor content integrity, fallback policy and publishing health." },
  { href: "/admin/email-delivery", parentHref: "/admin/system", label: "Email Delivery", icon: Mail, roles: ["ADMIN"], section: "controls", description: "Monitor transactional email delivery health and test sending readiness." },
  { href: "/admin/settings", label: "Settings", icon: Settings, roles: ["ADMIN"], section: "controls", description: "Manage authoritative persisted platform controls." },
  { href: "/admin/platforms/devices", parentHref: "/admin/platform-health", label: "Platform Metrics", icon: MonitorSmartphone, roles: ["ADMIN"], section: "controls", description: "Platform checks and app download reporting." },
];

export function isAdminNavItemActive(itemHref: string, pathname: string) {
  const destination = itemHref.split("?")[0];
  if (destination === "/admin") return pathname === destination || pathname === destination + "/";
  return pathname === destination || pathname.startsWith(`${destination}/`);
}

const previewTesterNavigation: AdminNavDefinition = { href: "/admin/preview-testers", parentHref: "/admin/settings", label: "Team Access", icon: UserCheck, roles: ["ADMIN"], section: "controls", description: "Manage Preview team roles, access and developer build notifications." };

export function getAdminNavForRole(role: AdminRole, includePreviewTesters = false) {
  return [...adminNavigation, ...(includePreviewTesters ? [previewTesterNavigation] : [])].filter((item) => item.roles.includes(role));
}

export type AdminHeaderGroup = {
  label: string;
  links: AdminHeaderEntry[];
};

type AdminHeaderEntry = { item: AdminNavDefinition; children: AdminNavDefinition[] };

/**
 * Keep the header focused on parent workspaces. Child routes remain available
 * for search, deep links and source actions without competing for navbar space.
 */
export function getAdminHeaderGroups(role: AdminRole, includePreviewTesters = false): AdminHeaderGroup[] {
  const visible = getAdminNavForRole(role, includePreviewTesters);
  const byHref = new Map(visible.map((item) => [item.href, item]));

  return adminNavigationGroups.map((group) => {
    const links = group.hrefs.flatMap((href) => {
      const item = byHref.get(href);
      if (!item) return [];
      const children = visible.filter((candidate) => candidate.parentHref === href);
      return [{ item, children }];
    });
    return { label: group.label, links };
  }).filter((group) => group.links.length > 0);
}

const workspaceSections: Readonly<Record<string, {
  landingLabel: string;
  label?: string;
  alternatePaths?: readonly string[];
}>> = {
  "/admin/users": { label: "Users & Bots", landingLabel: "Users Directory", alternatePaths: ["/admin/journeys"] },
  "/admin/platform-health": { landingLabel: "Platform Health", alternatePaths: ["/admin/platforms"] },
  "/admin/searches/activity": { landingLabel: "Search Records", alternatePaths: ["/admin/searches"] },
  "/admin/confirmed-trips": { landingLabel: "Trips Directory" },
  "/admin/support": { landingLabel: "Support Tickets" },
  "/admin/provider-management": { landingLabel: "Provider Management" },
  "/admin/content": { landingLabel: "Content Overview" },
  "/admin/system": { landingLabel: "System Overview" },
};

type AdminViewParams = Pick<URLSearchParams, "getAll">;

function providerViewHref(pathname: string, searchParams?: AdminViewParams) {
  const path = pathname.replace(/\/$/, "");
  if (path === "/admin/referral-attribution") return "/admin/providers?view=attribution";
  if (path !== "/admin/providers") return null;
  const views = searchParams?.getAll("view");
  // Match the report page's scalar view parameter. Repeated values render Health.
  return views?.length === 1 && views[0] === "attribution"
    ? "/admin/providers?view=attribution"
    : "/admin/providers";
}

export function getActiveAdminHeaderEntry(groups: AdminHeaderGroup[], pathname: string, searchParams?: AdminViewParams) {
  const entries = groups.flatMap((group) => group.links);
  const providerHref = providerViewHref(pathname, searchParams);
  if (providerHref) return entries.find(({ children }) => children.some(({ href }) => href === providerHref));
  return entries.find(({ item, children }) =>
    isAdminNavItemActive(item.href, pathname)
    || children.some(({ href }) => !href.includes("?") && isAdminNavItemActive(href, pathname))
    || workspaceSections[item.href]?.alternatePaths?.some((href) => isAdminNavItemActive(href, pathname))
  );
}

export function isAdminWorkspaceSectionActive(
  pathname: string,
  href: string,
  searchParams?: Pick<URLSearchParams, "get" | "getAll">,
): boolean {
  pathname = pathname.replace(/\/$/, "");
  const providerHref = providerViewHref(pathname, searchParams);
  if (providerHref) return href === providerHref;
  const destination = href;
  const unlinkedHandoff = pathname === "/admin/redirects"
    ? searchParams?.getAll("view").length === 1 && searchParams.get("view") === "unlinked"
    : /^\/admin\/redirects\/[^/]+$/.test(pathname) && searchParams?.getAll("origin").length === 1
      && ["unlinked-handoffs", "providers-attribution", "referral-attribution"].includes(searchParams.get("origin") ?? "");
  if (destination === "/admin/redirects?view=unlinked") return Boolean(unlinkedHandoff);
  if (destination === "/admin/redirects" && unlinkedHandoff) return false;
  if (destination === "/admin/searches/activity") return isAdminNavItemActive("/admin/searches", pathname);
  // The same history route is reachable from both global directories and Activity.
  // A validated same-identity Activity return keeps the Users Directory selected.
  const history = /^\/admin\/users\/(?:user|guest)\/[^/]+\/(devices|pages)\/?$/.exec(pathname);
  if (history && ["/admin/users", "/admin/users/devices", "/admin/users/pages"].includes(destination)) {
    const activityPath = pathname.replace(/\/(devices|pages)\/?$/, "/activity");
    const returnPath = activityJourneyReturnHref(searchParams?.get("activityReturn"))?.split("?")[0];
    // Both the compact overview and the full history belong to this identity.
    // A different identity, external URL or unrelated directory remains invalid.
    const fromActivity = returnPath === activityPath || returnPath === activityPath + "/all";
    return destination === (fromActivity ? "/admin/users" : "/admin/users/" + history[1]);
  }
  // Only platform-wide monitoring belongs to the separate Platforms workspace.
  if (destination === "/admin/users") return (pathname === destination
    || pathname === "/admin/journeys" || pathname.startsWith("/admin/journeys/")
    || /^\/admin\/users\/live-guest\/[A-Za-z0-9_-]{43}\/activity(?:\/all)?\/?$/.test(pathname)
    || /^\/admin\/users\/(?:user|guest)\/[^/]+(?:\/.*)?$/.test(pathname));
  if (destination === "/admin/content") return pathname === destination || pathname === "/admin/content/homepage";
  if (destination === "/admin/system") return pathname === destination;
  if (destination === "/admin/confirmed-trips") {
    return pathname === destination || pathname.startsWith("/admin/confirmed-trips/records");
  }
  return pathname === destination || pathname.startsWith(destination + "/");
}

export type AdminWorkspaceSections = {
  label: string;
  links: Array<Pick<AdminNavDefinition, "href" | "label" | "icon"> & { children?: Array<Pick<AdminNavDefinition, "href" | "label" | "icon">> }>;
};

export function getAdminWorkspaceSections(pathname: string, role: AdminRole, searchParams?: AdminViewParams): AdminWorkspaceSections | null {
  const active = getActiveAdminHeaderEntry(getAdminHeaderGroups(role), pathname, searchParams);
  if (!active) return null;

  const { item, children } = active;
  const workspace = workspaceSections[item.href];
  if (!workspace) return null;
  return {
    label: workspace.label ?? item.label,
    links: [
      { href: item.href, label: workspace.landingLabel, icon: item.icon },
      ...children.map(({ href, label, icon }) => ({ href, label, icon,
        children: getAdminNavForRole(role).filter(child => child.parentHref === href)
          .map(({ href, label, icon }) => ({ href, label, icon })),
      })),
    ],
  };
}
