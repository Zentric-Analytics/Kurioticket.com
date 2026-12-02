"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { ChevronDown, LogOut, Settings, Building2 } from "lucide-react";
import { getActiveAdminHeaderEntry, getAdminHeaderGroups, getAdminWorkspaceSections, isAdminWorkspaceSectionActive, type AdminRole } from "@/lib/adminNavigation";
import { KurioticketLogo } from "@/components/brand/KurioticketLogo";
import { AdminWorkspaceSearchProvider, AdminSearchTrigger, AdminSearchHeader, AdminSearchContent } from "./AdminWorkspaceSearch";

import { AdminNotificationsPanel } from "./AdminNotificationsPanel";
import { useAdminBehavioralSection } from "./AdminBehavioralObserver";

type HeaderGroup = ReturnType<typeof getAdminHeaderGroups>[number];
type HeaderItem = HeaderGroup["links"][number]["item"];

function HeaderNavLink({ item, pathname, selected }: { item: HeaderItem; pathname: string; selected: boolean }) {
  const Icon = item.icon;
  // Match the public Hotel navbar: white surface, compact semibold type and dark navy copy.
  const style = "text-[#021C2B]/85 hover:bg-[#004BB8]/5 hover:text-[#021C2B]";
  const underline = selected
    ? " after:absolute after:-bottom-1 after:left-1 after:right-1 after:h-0.5 after:rounded-full after:bg-[#004BB8]"
    : "";
  return (
    <Link href={item.href} aria-current={selected ? (pathname === item.href || pathname === item.href + "/" ? "page" : "location") : undefined}
      className={"relative inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 text-[13px] font-semibold leading-none tracking-[-0.005em] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/25 " + style + underline}>
      <Icon size={13} aria-hidden="true" className="h-[13px] w-[13px] shrink-0" />
      <span>{item.label}</span>
    </Link>
  );
}

function Navigation({ groups, pathname }: { groups: HeaderGroup[]; pathname: string }) {
  const searchParams = useSearchParams();
  const activeHref = getActiveAdminHeaderEntry(groups, pathname, searchParams)?.item.href;
  return (
    <nav aria-label="Admin navigation" className="flex w-max min-w-full flex-nowrap items-center justify-start gap-2 whitespace-nowrap lg:gap-1 xl:gap-2">
      {groups.flatMap(group => group.links).map(entry =>
        <HeaderNavLink key={entry.item.href} item={entry.item} pathname={pathname} selected={entry.item.href === activeHref} />
      )}
    </nav>
  );
}

function WorkspaceSidebar({ pathname, role }: { pathname: string; role: AdminRole }) {
  const searchParams = useSearchParams();
  const sections = getAdminWorkspaceSections(pathname, role, searchParams);
  const title = sections?.label ?? "Workspace";
  const [collapsedAt, setCollapsedAt] = useState<string | null>(null);
  const unlinkedActive = isAdminWorkspaceSectionActive(pathname, "/admin/redirects?view=unlinked", searchParams);
  const disclosureKey = pathname + (unlinkedActive ? "#unlinked" : "");
  const expanded = collapsedAt !== disclosureKey;

  return (
    <aside aria-label={title + " navigation"} className="admin-sticky-sidebar min-w-0 border-b border-[#D8E1EC] pb-4 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-4">
      <h2 className="px-2 text-[15px] font-semibold text-[#020617]">{title}</h2>
      <nav aria-label={title + " subsections"} className="mt-4 space-y-4">
        <div>
          <div className="mt-1 flex flex-col gap-0.5">
            {sections?.links.map(link => {
              const Icon = link.icon;
              const active = isAdminWorkspaceSectionActive(pathname, link.href, searchParams);
              const hasChildren = Boolean(link.children?.length);
              const selected = active || link.children?.some(child => isAdminWorkspaceSectionActive(pathname, child.href, searchParams));
              return (
                <div key={link.href} className="min-w-0">
                  <div className={"flex min-w-0 items-stretch rounded-r-md " + (selected ? "bg-[#F2F7FF]" : "")}>
                    <Link href={link.href} aria-current={active ? "page" : undefined}
                      className={"flex min-h-10 min-w-0 flex-1 items-center gap-2.5 rounded-r-md border-l-2 px-3 py-2 text-[13px] font-medium leading-5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#004BB8]/30 " +
                        (selected ? "border-[#004BB8] bg-[#F2F7FF] text-[#004BB8]" : "border-transparent text-[#475569] hover:bg-[#F8FAFC] hover:text-[#020617]")}>
                      <Icon size={15} aria-hidden="true" className="shrink-0" />
                      <span className="min-w-0">{link.label}</span>
                    </Link>
                    {hasChildren ? <button type="button" aria-label={(expanded ? "Collapse " : "Expand ") + link.label}
                      aria-expanded={expanded} aria-controls="admin-handoff-subsections"
                      className="shrink-0 px-2 text-[#004BB8] focus-visible:outline-2 focus-visible:outline-[#004BB8]"
                      onClick={() => setCollapsedAt(expanded ? disclosureKey : null)}>
                      <ChevronDown size={14} aria-hidden="true" className={expanded ? "" : "-rotate-90"} />
                    </button> : null}
                  </div>
                  {hasChildren ? <div id="admin-handoff-subsections" hidden={!expanded} className="relative ml-5 border-l border-[#94A3B8] pl-2 pt-1">
                    {expanded && link.children?.map(child => {
                      const current = isAdminWorkspaceSectionActive(pathname, child.href, searchParams);
                      return <Link key={child.href} href={child.href} aria-current={current ? "page" : undefined}
                        className={"relative block min-w-0 rounded-md px-2 py-2 text-[13px] font-medium leading-5 before:absolute before:-left-2 before:top-1/2 before:w-2 before:border-t before:border-[#94A3B8] focus-visible:outline-2 focus-visible:outline-[#004BB8] " +
                          (current ? "bg-[#E4EEFC] text-[#004BB8]" : "text-[#475569] hover:bg-[#F8FAFC] hover:text-[#020617]")}>
                        {child.label}
                      </Link>;
                    })}
                  </div> : null}
                </div>
              );
            })}
          </div>
        </div>
      </nav>
    </aside>
  );
}

function AdminHeaderMenus({ adminEmail, adminName, role, headerRef }: {
  adminEmail?: string | null;
  adminName?: string | null;
  role: AdminRole;
  headerRef: RefObject<HTMLElement | null>;
}) {
  const [openMenu, setOpenMenu] = useState<"profile" | "notifications" | null>(null);
  useAdminBehavioralSection("notifications", openMenu === "notifications");
  const rootRef = useRef<HTMLDivElement>(null);
  const notificationTriggerRef = useRef<HTMLButtonElement>(null);
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const name = adminName || adminEmail || "Admin";
  const initial = name.slice(0, 1).toUpperCase();

  useEffect(() => {
    if (!openMenu) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (openMenu === "notifications") notificationTriggerRef.current?.focus();
      else profileTriggerRef.current?.focus();
      setOpenMenu(null);
    };
    const onPointer = (event: PointerEvent) => {
      // The notification panel remains beside the page until explicitly closed.
      if (openMenu === "profile" && event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpenMenu(null);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [openMenu]);

  return <div ref={rootRef} className="flex items-center gap-2 sm:gap-3">
    {role === "ADMIN" ? <AdminNotificationsPanel
      open={openMenu === "notifications"}
      onToggle={() => setOpenMenu(value => value === "notifications" ? null : "notifications")}
      onClose={() => { setOpenMenu(null); notificationTriggerRef.current?.focus(); }}
      headerRef={headerRef}
      triggerRef={notificationTriggerRef}
    /> : null}
    <div className="relative">
      <button ref={profileTriggerRef} type="button" onClick={() => setOpenMenu(value => value === "profile" ? null : "profile")} aria-expanded={openMenu === "profile"} aria-label="Admin profile"
        className="flex items-center gap-2 rounded-xl p-1.5 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6D28D9]/30">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-100 text-sm font-bold text-indigo-700">{initial}</span>
        <ChevronDown size={15} className="text-slate-500" aria-hidden="true" />
      </button>
      {openMenu === "profile" ? <div className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
        <div className="border-b border-slate-100 px-3 py-2"><p className="truncate text-sm font-semibold">{name}</p><p className="truncate text-xs text-slate-500">{adminEmail || role}</p><p className="mt-1 text-xs font-semibold text-indigo-700">{role}</p></div>
        {([{ href: "/admin/settings", label: "Admin settings", icon: Settings }, { href: "/", label: "Switch to public site", icon: Building2 }, { href: "/api/auth/signout", label: "Logout", icon: LogOut }]).map(({ href, label, icon: Icon }) => <Link key={href} href={href} onClick={() => setOpenMenu(null)} className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><Icon size={16} aria-hidden="true" />{label}</Link>)}
      </div> : null}
    </div>
  </div>;
}

export function AdminHorizontalShell({ children, adminEmail, adminName, adminRole, showPreviewTesters = false }: {
  children: React.ReactNode; adminEmail?: string | null; adminName?: string | null; adminRole: string; showPreviewTesters?: boolean;
}) {
  const role: AdminRole = adminRole === "SUPPORT" || adminRole === "USER" ? adminRole : "ADMIN";
  const groups = getAdminHeaderGroups(role, showPreviewTesters);
  const pathname = usePathname();
  const isOverview = pathname === "/admin" || pathname === "/admin/";
  const isSettings = pathname === "/admin/settings" || pathname.startsWith("/admin/settings/") || pathname === "/admin/preview-testers";
  const contentLanding = pathname === "/admin/content" || pathname === "/admin/content/";
  const workspaceRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  // Keep the sticky navigation offset aligned with the real header height, including search and zoom.
  useLayoutEffect(() => {
    if (!headerRef.current || !workspaceRef.current) return;
    const header = headerRef.current;
    const workspace = workspaceRef.current;
    const updateHeaderHeight = () => {
      workspace.style.setProperty("--admin-header-height", `${header.getBoundingClientRect().height}px`);
    };
    updateHeaderHeight();
    const observer = new ResizeObserver(updateHeaderHeight);
    observer.observe(header);
    return () => {
      observer.disconnect();
      workspace.style.removeProperty("--admin-header-height");
    };
  }, [contentLanding]);


  // Every non-Overview Admin workspace uses a white canvas. Keep the established
  // Overview surface unchanged; route-specific flags remain for contract QA.
  const usersDirectory = pathname === "/admin/users" || pathname === "/admin/users/";
  const visitorJourneysWorkspace = pathname === "/admin/journeys" || pathname.startsWith("/admin/journeys/");
  const userActivity = /^\/admin\/users\/(?:user|guest)\/[a-z0-9_-]{6,80}\/activity\/?$/i.test(pathname)
    || /^\/admin\/users\/live-guest\/[A-Za-z0-9_-]{43}\/activity\/?$/.test(pathname);
  const searchDetail = /^\/admin\/searches\/[a-z0-9_-]{6,128}\/?$/i.test(pathname);
  const searchesWorkspace = pathname === "/admin/searches" || pathname === "/admin/searches/" || pathname === "/admin/searches/activity" || pathname === "/admin/searches/activity/" || searchDetail;
  const supportWorkspace = pathname === "/admin/support" || pathname.startsWith("/admin/support/");
  const providersWorkspace = pathname === "/admin/providers" || pathname === "/admin/providers/";
  const providerReportingWorkspace = pathname === "/admin/referral-attribution"
    || pathname === "/admin/referral-attribution/"
    || pathname === "/admin/redirects" || pathname === "/admin/redirects/"
    || /^\/admin\/redirects\/[^/]+\/?$/.test(pathname);
  // Account deletion requests and their detail pages share the white Support workspace.
  const accountDeletionWorkspace = pathname === "/admin/account-deletions" || pathname === "/admin/account-deletions/";
  const accountDeletionParts = pathname.split("/").filter(Boolean);
  const accountDeletionDetail = accountDeletionParts.length === 3
    && accountDeletionParts[0] === "admin"
    && accountDeletionParts[1] === "account-deletions";
  // All Content lists, drafts and editors use the same white workspace as Support details.
  const contentWorkspace = pathname === "/admin/content" || pathname.startsWith("/admin/content/");
  const auditLogsWorkspace = pathname === "/admin/logs" || pathname === "/admin/logs/";
  const emailDeliveryWorkspace = pathname === "/admin/email-delivery" || pathname === "/admin/email-delivery/";
  const settingsWorkspace = pathname === "/admin/settings" || pathname.startsWith("/admin/settings/") || pathname === "/admin/preview-testers";
  const notificationsWorkspace = pathname === "/admin/notifications" || pathname === "/admin/notifications/";
  const homepageFaresWorkspace = pathname === "/admin/homepage-fares" || pathname.startsWith("/admin/homepage-fares/");
  const hotelCarsWorkspace = pathname === "/admin/hotels" || pathname === "/admin/hotels/" || pathname === "/admin/cars" || pathname === "/admin/cars/";
  const whiteWorkspace = userActivity || pathname === "/admin/platform-health" || pathname === "/admin/platform-health/" || pathname === "/admin/system" || pathname === "/admin/system/" || pathname === "/admin/system/cms-health" || pathname === "/admin/system/cms-health/" || auditLogsWorkspace || emailDeliveryWorkspace || settingsWorkspace || usersDirectory || visitorJourneysWorkspace || searchesWorkspace || supportWorkspace
    || providersWorkspace || providerReportingWorkspace || hotelCarsWorkspace || accountDeletionWorkspace || accountDeletionDetail || contentWorkspace || notificationsWorkspace || homepageFaresWorkspace || !isOverview;
  return <AdminWorkspaceSearchProvider account={adminEmail || "admin"}><div ref={workspaceRef} className={"min-h-screen text-slate-950 " + (whiteWorkspace ? "bg-white" : "bg-[#f1f5fb]") + (isOverview ? " admin-overview-shell" : "")}>
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur">
      <AdminSearchHeader>
      <div className="mx-auto flex h-16 w-full max-w-[1920px] items-center justify-between gap-4 pl-2 pr-4 sm:pr-6 lg:pr-10">
        <div className="flex min-w-0 items-center gap-2">
          {/* Official Kurioticket mark stays in the top-left header beside the title at every width. */}
          <Link href="/admin" aria-label="Kurioticket Admin overview"
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
            <KurioticketLogo variant="mark" className="h-11 w-11" markClassName="h-11 w-11" />
          </Link>
          <div className="min-w-0">
            <p className="truncate text-base font-semibold tracking-[-0.01em] text-[#021C2B]">Kurioticket Admin</p>
            <p className="truncate text-xs font-medium text-[#475569]">Secure internal workspace</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <AdminSearchTrigger />
          <AdminHeaderMenus key={pathname} adminEmail={adminEmail} adminName={adminName} role={role} headerRef={headerRef} />
        </div>
      </div>
      <div className="min-w-0 border-t border-slate-100">
        <div role="region" aria-label="Admin navigation links" tabIndex={0}
          className="mx-auto w-full max-w-[1920px] overflow-x-auto overscroll-x-contain px-2 pb-2 pt-2 sm:px-3 xl:px-5 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#004BB8]">
          <Navigation groups={groups} pathname={pathname} />
        </div>
      </div>
      </AdminSearchHeader>
    </header>
    <main className={"mx-auto w-full max-w-[1920px] " + (isOverview ? "admin-overview-workspace px-4 py-5 sm:px-6 lg:px-10" : "px-4 py-5 sm:px-5 lg:px-6")}>
      <AdminSearchContent>
        {!isOverview && !isSettings && role === "ADMIN" ? (
          <div className="grid min-w-0 grid-cols-1 gap-5 bg-white lg:grid-cols-[196px_minmax(0,1fr)] lg:gap-4">
            <WorkspaceSidebar pathname={pathname} role={role} />
            <div data-admin-page-content className="min-w-0">{children}</div>
          </div>
        ) : (
          <>{children}</>
        )}
      </AdminSearchContent>
    </main>

  </div></AdminWorkspaceSearchProvider>;
}
