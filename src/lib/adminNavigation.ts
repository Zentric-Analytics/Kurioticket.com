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

const providerAttributionHref = "/admin/providers?view=attribution";

export const adminNavigation: AdminNavDefinition[] = [
  { href: "/admin/provider-management", label: "Provider Management", icon: Activity, roles: ["ADMIN"], section: "readiness", description: "Control display-only sandbox inventory across the production platform." },
  { href: "/admin", label: "Overview", icon: LayoutDashboard, roles: ["ADMIN"], section: "operations", description: "Operations dashboard and platform health." },
  { href: "/admin/users", label: "Users", icon: Users, roles: ["ADMIN"], section: "operations", description: "Manage customer accounts, roles and status." },
  { href: "/admin/users/online", parentHref: "/admin/users", label: "Online Users", icon: Activity, roles: ["ADMIN"], section: "operations", description: "Review verified current account and guest presence across platforms." },
  { href: "/admin/users/devices", parentHref: "/admin/users", label: "Device & Access", icon: MonitorSmartphone, roles: ["ADMIN"], section: "operations", description: "Find registered users and their recorded device sessions." },
  { href: "/admin/users/pages", parentHref: "/admin/users", label: "Pages Visited", icon: FileText, roles: ["ADMIN"], section: "operations", description: "Find registered users and consented guests with recorded page visits." },
  { href: "/admin/users/bots", parentHref: "/admin/users", label: "Bot Management", icon: Bot, roles: ["ADMIN"], section: "operations", description: "Review recorded bot identities and requests." },
  { href: "/admin/providers", parentHref: "/admin/provider-management", label: "Provider Health", icon: Activity, roles: ["ADMIN"], section: "readiness", description: "Monitor configured providers and operational health." },
  { href: "/admin/searches/activity", label: "Search Activity", icon: Search, roles: ["ADMIN"], section: "operations", description: "Review platform-wide search records, outcomes, and diagnostics." },
  { href: "/admin/confirmed-trips", label: "Trips", icon: ClipboardList, roles: ["ADMIN"], section: "operations", description: "Monitor provider-confirmed trips and their flight-status readiness." },
  { href: "/admin/confirmed-trips/monitoring", parentHref: "/admin/confirmed-trips", label: "Trip monitoring", icon: Activity, roles: ["ADMIN"], section: "operations", description: "Monitor trusted trip confirmations, provider deliveries and flight-status snapshots." },
  { href: "/admin/content", label: "Content", icon: FileText, roles: ["ADMIN"], section: "content", description: "Review admin-managed site content." },
  { href: "/admin/content/homepage/destinations", parentHref: "/admin/content", label: "Homepage destinations", icon: FileText, roles: ["ADMIN"], section: "content", description: "Manage published homepage destination content." },
  { href: "/admin/homepage-fares", parentHref: "/admin/content", label: "Homepage Fares", icon: Activity, roles: ["ADMIN"], section: "content", description: "Monitor and refresh provider-backed homepage fare readiness." },
  { href: "/admin/content/homepage/flight-routes", parentHref: "/admin/content", label: "Flight routes", icon: FileText, roles: ["ADMIN"], section: "content", description: "Manage published homepage flight routes." },
  { href: "/admin/content/homepage/hotel-destinations", parentHref: "/admin/content", label: "Hotel destinations", icon: Hotel, roles: ["ADMIN"], section: "content", description: "Manage homepage hotel destinations." },
  { href: "/admin/content/faqs", parentHref: "/admin/content", label: "FAQs", icon: BookOpen, roles: ["ADMIN"], section: "content", description: "Manage published frequently asked questions." },
  { href: "/admin/hotels", parentHref: "/admin/provider-management", label: "Hotels", icon: Hotel, roles: ["ADMIN"], section: "readiness", description: "Review hotel administration readiness." },
  { href: "/admin/cars", parentHref: "/admin/provider-management", label: "Cars", icon: Car, roles: ["ADMIN"], section: "readiness", description: "Review car administration readiness." },
  { href: "/admin/redirects", parentHref: "/admin/provider-management", label: "Provider Handoffs", icon: ClipboardList, roles: ["ADMIN"], section: "readiness", description: "Investigate verified outbound provider handoffs." },
  { href: providerAttributionHref, parentHref: "/admin/provider-management", label: "Referral Attribution", icon: Activity, roles: ["ADMIN"], section: "readiness", description: "Review provider referral-attribution reporting." },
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
  if (itemHref === "/admin") return pathname === itemHref;
  // The Search Activity workspace owns legacy search-detail routes as well as
  // its primary activity page. Never highlight it for unrelated Admin pages.
  if (itemHref === "/admin/searches/activity" && (pathname === "/admin/searches" || /^\/admin\/searches\/(?!activity(?:\/|$))[^/]+\/?$/.test(pathname))) return true;
  return pathname === itemHref || pathname.startsWith(`${itemHref}/`);
}

const previewTesterNavigation: AdminNavDefinition = { href: "/admin/preview-testers", parentHref: "/admin/settings", label: "Team Access", icon: UserCheck, roles: ["ADMIN"], section: "controls", description: "Manage Preview team roles, access and developer build notifications." };

export function getAdminNavForRole(role: AdminRole, includePreviewTesters = false) {
  return [...adminNavigation, ...(includePreviewTesters ? [previewTesterNavigation] : [])].filter((item) => item.roles.includes(role));
}

export type AdminHeaderGroup = {
  label: string;
  links: Array<{ item: AdminNavDefinition; children: AdminNavDefinition[] }>;
};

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

/**
 * Each secondary destination has one parent workspace. These are page-level
 * navigation groups; none of these links are repeated in the global header.
 * Keep legacy URLs working through explicit redirects for bookmarks and deep links.
 */
const workspaceSections: ReadonlyArray<{
  href: string;
  label: string;
  aliases?: readonly string[];
  links: ReadonlyArray<{ href: string; label: string }>;
}> = [
  {
    href: "/admin/users",
    label: "Users & Bots",
    aliases: ["/admin/journeys"],
    links: [
      { href: "/admin/users", label: "Users Directory" },
      { href: "/admin/users/online", label: "Online Users" },
      { href: "/admin/users/devices", label: "Device & Access" },
      { href: "/admin/users/pages", label: "Pages Visited" },
      { href: "/admin/users/bots", label: "Bot Management" },
    ],
  },
  {
    href: "/admin/platform-health",
    label: "Platforms",
    aliases: ["/admin/platforms"],
    links: [
      { href: "/admin/platform-health", label: "Platform Health" },
      { href: "/admin/platforms/devices", label: "Platform Metrics" },
    ],
  },
  {
    href: "/admin/searches/activity",
    label: "Search Activity",
    aliases: ["/admin/searches"],
    links: [
      { href: "/admin/searches/activity", label: "Search Records" },
    ],
  },
  {
    href: "/admin/confirmed-trips",
    label: "Trips",
    links: [
      { href: "/admin/confirmed-trips", label: "Trips Directory" },
      { href: "/admin/confirmed-trips/monitoring", label: "Trip Monitoring" },
    ],
  },
  {
    href: "/admin/support",
    label: "Support",
    links: [
      { href: "/admin/support", label: "Support Tickets" },
      { href: "/admin/account-deletions", label: "Deletion Requests" },
    ],
  },
  {
    href: "/admin/provider-management",
    label: "Provider Management",
    aliases: ["/admin/referral-attribution"],
    links: [
      { href: "/admin/provider-management", label: "Provider Management" },
      { href: "/admin/providers", label: "Provider Health" },
      { href: "/admin/hotels", label: "Hotels" },
      { href: "/admin/cars", label: "Cars" },
      { href: "/admin/redirects", label: "Provider Handoffs" },
      { href: providerAttributionHref, label: "Referral Attribution" },
    ],
  },
  {
    href: "/admin/content",
    label: "Content",
    links: [
      { href: "/admin/content", label: "Content Overview" },
      { href: "/admin/content/homepage/destinations", label: "Homepage Destinations" },
      { href: "/admin/homepage-fares", label: "Homepage Fares" },
      { href: "/admin/content/homepage/flight-routes", label: "Flight Routes" },
      { href: "/admin/content/homepage/hotel-destinations", label: "Hotel Destinations" },
      { href: "/admin/content/faqs", label: "FAQs" },
    ],
  },
  {
    href: "/admin/system",
    label: "System",
    links: [
      { href: "/admin/system", label: "System Overview" },
      { href: "/admin/logs", label: "Audit Logs" },
      { href: "/admin/system/cms-health", label: "CMS Health" },
      { href: "/admin/email-delivery", label: "Email Delivery" },
    ],
  },
] as const;

/**
 * Highlight exactly one section at a time, including legacy search detail URLs.
 * Providers renders its query-driven Attribution tab locally on the landing page.
 */
export function isAdminWorkspaceSectionActive(pathname: string, href: string, activityReturn?: string | null, providerView?: string | null): boolean {
  pathname = pathname.replace(/\/$/, "");
  const destination = href;
  const providerAttribution = pathname === "/admin/providers" && providerView === "attribution";
  if (href === providerAttributionHref) return providerAttribution || pathname === "/admin/referral-attribution";
  if (destination === "/admin/providers") return !providerAttribution && isAdminNavItemActive(destination, pathname);
  if (destination === "/admin/searches/activity") return isAdminNavItemActive(destination, pathname);
  // The same history route is reachable from both global directories and Activity.
  // A validated same-identity Activity return keeps the Users Directory selected.
  const history = /^\/admin\/users\/(?:user|guest)\/[^/]+\/(devices|pages)\/?$/.exec(pathname);
  if (history && ["/admin/users", "/admin/users/devices", "/admin/users/pages"].includes(destination)) {
    const activityPath = pathname.replace(/\/(devices|pages)\/?$/, "/activity");
    const returnPath = activityJourneyReturnHref(activityReturn)?.split("?")[0];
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
  links: Array<{ href: string; label: string }>;
};

function findAdminWorkspace(pathname: string) {
  return workspaceSections.find(({ links, aliases }) =>
    links.some(({ href }) => isAdminNavItemActive(href.split("?")[0], pathname))
      || aliases?.some((href) => isAdminNavItemActive(href, pathname)));
}

export function getActiveAdminSectionHref(pathname: string) {
  const path = pathname.replace(/\/$/, "");
  const workspace = findAdminWorkspace(path);
  if (workspace) return workspace.href;
  if (path === previewTesterNavigation.href) return previewTesterNavigation.parentHref;
  return adminNavigationGroups.flatMap((group) => group.hrefs).find((href) => isAdminNavItemActive(href, path));
}

export function getAdminWorkspaceSections(pathname: string, role: AdminRole): AdminWorkspaceSections | null {
  const group = findAdminWorkspace(pathname);
  if (!group) return null;
  const permitted = new Set(getAdminNavForRole(role).map((item) => item.href));
  if (!permitted.has(group.href)) return null;
  return {
    label: group.label,
    links: group.links.filter((link) => permitted.has(link.href)),
  };
}
