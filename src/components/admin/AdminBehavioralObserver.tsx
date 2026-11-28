"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { createActivityDelivery } from "@/lib/activityDelivery";
import { adminBehavioralContextHeader } from "@/lib/activityTrackingContract";

type RouteMarker = { routeTemplate: string; path: string; section?: string; explicitSection?: boolean; verifyCategory?: boolean };
type BrowserObserver = { arrival: (marker: RouteMarker) => void; sectionOpened: (section: string) => void };
const observerContext = createContext<BrowserObserver | null>(null);
const endpoint = "/api/admin/behavioral-activity";
type Delivery = { context: string; controller: AbortController; send: ReturnType<typeof createActivityDelivery<typeof endpoint>> };

function pathname() {
  return window.location.pathname.replace(/\/$/, "");
}

/** Call only after a page component rendered or a reviewed control opened. */
export function AdminBehavioralObserver({ context, destinationKeys, children }: {
  context: string;
  destinationKeys: readonly string[];
  children: ReactNode;
}) {
  const allowed = useMemo(() => new Set(destinationKeys), [destinationKeys]);
  const path = usePathname();
  const route = useRef<{ path: string; marker?: RouteMarker }>({ path: "" });
  const delivery = useRef<Delivery | null>(null);

  const deliver = useCallback((routeTemplate: string, section?: string) => {
    if (!allowed.has(section === undefined ? routeTemplate : `${routeTemplate}#${section}`)
      || typeof window.crypto.randomUUID !== "function") return;
    if (delivery.current?.context !== context) {
      delivery.current?.controller.abort();
      const controller = new AbortController();
      const send = createActivityDelivery<typeof endpoint>({
        request: (url, init) => fetch(url, init),
        currentContext: () => controller.signal,
        contextHeaders: () => ({ [adminBehavioralContextHeader]: context }),
      });
      delivery.current = { context, controller, send };
    }
    const { controller, send } = delivery.current;
    send(endpoint, { eventId: window.crypto.randomUUID(), routeTemplate,
      ...(section === undefined ? {} : { section }) }, controller.signal);
  }, [allowed, context]);

  useEffect(() => {
    // Leaving for an unobserved route still ends the previous occurrence.
    const activePath = pathname();
    if (route.current.path !== activePath) route.current = { path: activePath };
  }, [path]);

  useEffect(() => {
    function suspend() {
      if (delivery.current?.context !== context) return;
      delivery.current.controller.abort();
      delivery.current = null;
    }
    function leave() {
      suspend();
      route.current = { path: "" };
    }
    window.addEventListener("pagehide", leave);
    return () => {
      suspend();
      window.removeEventListener("pagehide", leave);
    };
  }, [context]);

  const observer = useMemo<BrowserObserver>(() => ({
    arrival(marker) {
      const activePath = pathname();
      if (document.visibilityState !== "visible" || activePath !== marker.path) return;
      const section = marker.verifyCategory && !document.querySelector(`a[data-admin-behavioral-active-category="${marker.section}"][aria-current="page"]`)
        ? undefined : marker.section;
      const previous = route.current.path === activePath ? route.current.marker : undefined;
      route.current = { path: activePath, marker: { ...marker, section } };
      if (!previous) deliver(marker.routeTemplate);
      if (section && section !== previous?.section && (previous || marker.explicitSection)) {
        deliver(marker.routeTemplate, section);
      }
    },
    sectionOpened(section) {
      const { path: observedPath, marker } = route.current;
      if (marker && document.visibilityState === "visible" && pathname() === observedPath) deliver(marker.routeTemplate, section);
    },
  }), [deliver]);

  useEffect(() => {
    let active = true;
    function disclosure(event: MouseEvent) {
      if (!event.isTrusted || !(event.target instanceof Element)) return;
      const details = event.target.closest("summary")?.parentElement;
      const closedDetails = details instanceof HTMLDetailsElement && !details.open ? details : null;
      const button = event.target.closest<HTMLButtonElement>("button[data-admin-behavioral-control]");
      const section = closedDetails?.dataset.adminBehavioralDisclosure ?? button?.dataset.adminBehavioralControl;
      if (!section) return;
      const expectedPath = pathname();
      window.requestAnimationFrame(() => {
        if (!active || pathname() !== expectedPath) return;
        const dialogId = button?.getAttribute("aria-controls");
        const dialog = dialogId ? document.getElementById(dialogId) : null;
        if ((closedDetails?.isConnected && closedDetails.open)
          || (button?.isConnected && (button.getAttribute("aria-expanded") === "true" || (dialog instanceof HTMLDialogElement && dialog.open)))) {
          observer.sectionOpened(section);
        }
      });
    }
    document.addEventListener("click", disclosure, true);
    return () => {
      active = false;
      document.removeEventListener("click", disclosure, true);
    };
  }, [observer]);

  return <observerContext.Provider value={observer}>{children}</observerContext.Provider>;
}

export function AdminBehavioralPageReady({ routeTemplate, path, section, explicitSection, verifyCategory }: RouteMarker) {
  const observer = useContext(observerContext);
  useEffect(() => {
    if (!observer) return;
    const arrive = () => observer.arrival({ routeTemplate, path, section, explicitSection, verifyCategory });
    // A streamed, discarded or prefetched page never commits this effect.
    const frame = window.requestAnimationFrame(arrive);
    document.addEventListener("visibilitychange", arrive);
    window.addEventListener("pageshow", arrive);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", arrive);
      window.removeEventListener("pageshow", arrive);
    };
  }, [observer, routeTemplate, path, section, explicitSection, verifyCategory]);
  return null;
}

export function useAdminBehavioralSection(section: string, open: boolean, visibleControl?: string | null) {
  const observer = useContext(observerContext);
  const previous = useRef<{ section: string; visibleControl?: string | null } | null>(null);
  useEffect(() => {
    const prior = previous.current;
    previous.current = observer && open ? { section, visibleControl } : null;
    if (observer && open && (!prior || prior.section !== section || prior.visibleControl !== visibleControl)) {
      observer.sectionOpened(section);
    }
  }, [observer, section, open, visibleControl]);
}
