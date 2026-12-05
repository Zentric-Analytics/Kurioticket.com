"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";
import { parseAccountAnalyticsPreference, type AccountAnalyticsPreference } from "@/lib/accountAnalyticsPreference";

import { CookieConsentPresentation } from "./CookieConsentPresentation";
import { isCookiePolicyFromPreferences } from "@/lib/cookieConsentCopy";
import { isPublicWebsitePresenceRoute, websitePresenceHeartbeatMs } from "@/lib/website-presence";
import {
  analyticsConsentStorageKey,
  analyticsConsentChangedEvent,
  analyticsConsentAccountKey,
  analyticsDenialCookie,
  analyticsBlockedCookie,
  hasAnalyticsBlockMarker,
  setBrowserAccountAnalyticsChoice,
  createVisitorConsentSynchronizer,
  getConfirmedBrowserAnalyticsSignal,
  hasAnalyticsDenial,
  isAnalyticsConsentStorageEvent,
  openAnalyticsSettingsEvent,
  parseAnalyticsConsent,
  resolveAnalyticsConsentChoice,
  type AnalyticsConsentChoice,
  type VisitorConsentSyncState,
} from "@/lib/analyticsConsentClient";

function readSavedChoice() {
  try {
    return parseAnalyticsConsent(window.localStorage.getItem(analyticsConsentStorageKey));
  } catch {
    return null;
  }
}

function saveChoice(choice: Exclude<AnalyticsConsentChoice, null>) {
  try {
    window.localStorage.setItem(analyticsConsentStorageKey, choice);
    return true;
  } catch {
    // The in-memory choice remains usable when browser storage is unavailable.
    return false;
  }
}

function isDenied() {
  try { return hasAnalyticsDenial(document.cookie); } catch { return false; }
}

function setDenied(denied: boolean) {
  try { document.cookie = analyticsDenialCookie(denied, window.location.protocol === "https:"); } catch { /* Cookies may be unavailable. */ }
}

function setBlocked(kind: "account" | "undecided") {
  try { document.cookie = analyticsBlockedCookie(kind, window.location.protocol === "https:"); } catch { /* Storage unavailable. */ }
}

async function requestIdentity(url: string, init: RequestInit) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (init.signal?.aborted) abort();
  else init.signal?.addEventListener("abort", abort, { once: true });
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    return await fetch(url, { ...init, signal: controller.signal, referrerPolicy: "origin" });
  } finally {
    window.clearTimeout(timeout);
    init.signal?.removeEventListener("abort", abort);
  }
}

/** Mobile preview documents deliberately omit all website consent lifecycle work. */
export function AnalyticsConsentRouteBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  if (!pathname || pathname === "/mobile/legal" || pathname.startsWith("/mobile/legal/")) return null;
  return children;
}

export function AnalyticsConsentBridge() {
  return <AnalyticsConsentRouteBoundary><WebsiteAnalyticsConsentBridge /></AnalyticsConsentRouteBoundary>;
}

/** Only the optional analytics flow depends on this component's network work. */
function WebsiteAnalyticsConsentBridge() {
  const { data: session, status } = useSession();
  const accountKey = analyticsConsentAccountKey(status, session?.user);
  return accountKey ? <ScopedWebsiteAnalyticsConsentBridge key={accountKey} accountKey={accountKey}/> : null;
}

function ScopedWebsiteAnalyticsConsentBridge({ accountKey }: { accountKey: string }) {
  const accountScoped = accountKey !== "guest";
  const [choice, setChoice] = useState<AnalyticsConsentChoice>(null);
  // A new visitor may see a suggested On draft, but actual consent remains null
  // until an explicit choice. Never persist or sync this draft as consent.
  const [draftAnalytics, setDraftAnalytics] = useState(true);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [decisionPending, setDecisionPending] = useState(false);
  const [syncState, setSyncState] = useState<VisitorConsentSyncState>("idle");
  const choiceRef = useRef<AnalyticsConsentChoice>(null);
  const saveFailedRef = useRef(false);
  const decisionPendingRef = useRef(false);
  const revisionRef = useRef(0);
  const activeRef = useRef(false);
  const accountKeyRef = useRef<string | null>(null);
  const synchronizerRef = useRef<ReturnType<typeof createVisitorConsentSynchronizer> | null>(null);

  // Keep the last verified choice separate from the availability of a fresh read.
  // A transport failure is not a new consent decision.
  const accountPreferenceRef = useRef<AccountAnalyticsPreference | null>(null);
  const accountPreferenceAvailableRef = useRef(false);
  const accountReadRequestRef = useRef(0);
  const accountMutationRef = useRef<{ choice: Exclude<AnalyticsConsentChoice, null>; revision: number } | null>(null);
  const pathname = usePathname();
  const consentConfirmed = syncState === "saved" && choice === "granted" && !decisionPending;
  useLayoutEffect(() => {
    accountKeyRef.current = accountKey;
    if (accountScoped) { setBrowserAccountAnalyticsChoice(accountKey, null); setBlocked("account"); }
    return () => { if (accountScoped) setBrowserAccountAnalyticsChoice(accountKey, null); };
  }, [accountKey, accountScoped]);

  const applyAccountPreference = useCallback((preference: AccountAnalyticsPreference) => {
    if (!activeRef.current || preference.accountId !== accountKey || (accountPreferenceRef.current && preference.revision < accountPreferenceRef.current.revision)) return;
    accountPreferenceRef.current = preference;
    accountPreferenceAvailableRef.current = true;
    choiceRef.current = preference.choice;
    setBrowserAccountAnalyticsChoice(accountKey, preference.choice);
    if (preference.choice === "granted") setDenied(false); else setBlocked("account");
    setChoice(preference.choice);
    setDraftAnalytics(preference.choice !== "declined");
    setReady(true);
    if (preference.choice === null) {
      decisionPendingRef.current = false;
      setDecisionPending(false);
    }
    void synchronizerRef.current?.sync({ choice: preference.choice, accountKey }, true);
  }, [accountKey]);

  const refreshAccountPreference = useCallback(async () => {
    if (!accountScoped || accountMutationRef.current) return;
    const generation = revisionRef.current;
    const request = ++accountReadRequestRef.current;
    const isCurrent = () => activeRef.current && generation === revisionRef.current && request === accountReadRequestRef.current && !accountMutationRef.current;
    try {
      const response = await requestIdentity("/api/identity/account-consent", {
        method: "GET", credentials: "same-origin", cache: "no-store",
      });
      const preference = response.ok ? parseAccountAnalyticsPreference(await response.json()) : null;
      if (!isCurrent()) return;
      if (!preference || preference.accountId !== accountKey) throw new Error("Account preferences unavailable.");
      if (!accountPreferenceAvailableRef.current || accountPreferenceRef.current?.revision !== preference.revision || choiceRef.current !== preference.choice) {
        applyAccountPreference(preference);
      }
    } catch {
      if (!isCurrent()) return;
      // Preserve the last verified choice and revision, but suspend optional
      // delivery and the initial consent UI until the account can be read again.
      // An unavailable first read must not be presented as an undecided account.
      accountPreferenceAvailableRef.current = false;
      setBrowserAccountAnalyticsChoice(accountKey, null);
      setBlocked("account");
      setReady(false);
      setSyncState("error");
      void synchronizerRef.current?.sync({ choice: null, accountKey }, true);
    }
  }, [accountScoped, accountKey, applyAccountPreference]);

  const submitAccountChoice = useCallback(async () => {
    const mutation = accountMutationRef.current;
    if (!mutation) return;
    const generation = revisionRef.current;
    setSyncState("saving");
    try {
      const response = await requestIdentity("/api/identity/account-consent", {
        method: "PUT", credentials: "same-origin", cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountId: accountKey, revision: mutation.revision, choice: mutation.choice }),
      });
      const preference = response.ok || response.status === 409 ? parseAccountAnalyticsPreference(await response.json()) : null;
      if (!activeRef.current || generation !== revisionRef.current || accountMutationRef.current !== mutation) return;
      if (!preference || preference.accountId !== accountKey) throw new Error("Account preferences unavailable.");
      accountMutationRef.current = null;
      if (response.status === 409 && preference.choice !== mutation.choice) {
        // Do not retry a conflicting stale decision with a new revision. Show
        // the actual server choice and require the user to choose again.
        decisionPendingRef.current = false;
        setDecisionPending(false);
        setEditing(true);
      }
      applyAccountPreference(preference);
    } catch {
      if (activeRef.current && generation === revisionRef.current) setSyncState("error");
    }
  }, [accountKey, applyAccountPreference]);

  useEffect(() => {
    activeRef.current = true;
    if (synchronizerRef.current === null) {
      synchronizerRef.current = createVisitorConsentSynchronizer({
        request: requestIdentity,
        bindBrowserConfirmation: true,
        readChoice: () => {
          if (accountScoped) return accountMutationRef.current || !accountPreferenceAvailableRef.current ? null : choiceRef.current;
          const nextChoice = resolveAnalyticsConsentChoice({ saved: readSavedChoice(), current: choiceRef.current, saveFailed: saveFailedRef.current, denied: isDenied() });
          if (nextChoice !== choiceRef.current) {
            choiceRef.current = nextChoice;
            if (activeRef.current) setChoice(nextChoice);
          }
          return nextChoice;
        },
        onState: (nextState) => { if (activeRef.current && !accountMutationRef.current && (!accountScoped || accountPreferenceAvailableRef.current)) setSyncState(nextState); },
        onSaved: (confirmed) => {
          if (accountScoped && !accountPreferenceAvailableRef.current) return;
          if (activeRef.current && !accountMutationRef.current && confirmed.accountKey === accountKey) window.dispatchEvent(new CustomEvent(analyticsConsentChangedEvent, { detail: { confirmed: confirmed.choice === "granted", accountKey: confirmed.accountKey, proof: confirmed.proof } }));
          if (!activeRef.current || !decisionPendingRef.current || confirmed.choice !== choiceRef.current) return;
          if (!accountScoped && confirmed.accountKey === "guest" && confirmed.choice) {
            // Only the explicit, completed decision, and only an existing signed
            // session can create this minimal observation. Failure cannot block services.
            void requestIdentity("/api/identity/guest-consent", {
              method: "POST", credentials: "same-origin", cache: "no-store", keepalive: true,
              headers: { "Content-Type": "application/json" }, body: JSON.stringify({ choice: confirmed.choice }),
            }).catch(() => undefined);
          }
          decisionPendingRef.current = false;
          setEditing(false);
          setDecisionPending(false);
        },
        exclusively: async (work) => {
          // Web Locks serialise cookie changes across tabs where supported. The
          // synchronizer also rechecks storage after responses for other browsers.
          if (navigator.locks) return navigator.locks.request("kurioticket:analytics-consent", work);
          return work();
        },
      });
    }
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 4000);
    const initialRevision = revisionRef.current;

    async function initialise() {
      if (accountScoped) { window.clearTimeout(timeout); await refreshAccountPreference(); return; }
      // Account blocking is not a guest refusal. Restore the separate local
      // guest preference on sign-out, not the former account decision.
      if (hasAnalyticsBlockMarker(document.cookie, "account")) setDenied(readSavedChoice() === "declined");
      const savedChoice = isDenied() ? "declined" : readSavedChoice();
      let initialChoice = savedChoice;
      let verifiedUndecided = false;
      if (!initialChoice) {
        try {
          const response = await fetch("/api/identity/visitor", {
            credentials: "same-origin", cache: "no-store", signal: controller.signal, referrerPolicy: "origin",
          });
          if (response.ok) {
            const result = await response.json() as { analyticsTracking?: string };
            if (result.analyticsTracking === "enabled") initialChoice = "granted";
            else if (result.analyticsTracking === "disabled") {
              try { verifiedUndecided = window.localStorage.getItem(analyticsConsentStorageKey) === null; } catch { /* Unknown storage state. */ }
            }
          }
        } catch {
          // Unavailable status never constitutes consent.
        }
      }
      await Promise.resolve();
      if (cancelled) return;
      window.clearTimeout(timeout);
      if (controller.signal.aborted && !savedChoice) {
        if (activeRef.current) setReady(true);
        return;
      }
      if (revisionRef.current === initialRevision) {
        // A refusal can arrive in another tab while GET is in flight.
        if (isDenied()) initialChoice = "declined";
        choiceRef.current = initialChoice;
        if (initialChoice) { saveFailedRef.current = !saveChoice(initialChoice); setDenied(initialChoice === "declined"); }
        else if (verifiedUndecided) setBlocked("undecided");
        setChoice(initialChoice);
        setDraftAnalytics(initialChoice !== "declined");
      }
      setReady(true);
    }

    void initialise();

    function handleStorage(event: StorageEvent) {
      // A delayed notification must reconcile the current preference, and a
      // sessionStorage clear does not change this origin's analytics choice.
      if (accountScoped || !isAnalyticsConsentStorageEvent(event)) return;
      const storedChoice = readSavedChoice();
      if (storedChoice === "declined") setDenied(true);
      else if (storedChoice === null && !isDenied()) setBlocked("undecided");
      const nextChoice = isDenied() ? "declined" : storedChoice;
      revisionRef.current += 1;
      choiceRef.current = nextChoice;
      saveFailedRef.current = false;
      setChoice(nextChoice);
      setDraftAnalytics(nextChoice === "granted");
      // Reconfirm even when this tab's React preference value did not change.
      void synchronizerRef.current!.sync({ choice: nextChoice, accountKey: accountKeyRef.current }, true);
    }
    function openSettings() {
      if (!accountScoped && isDenied()) { choiceRef.current = "declined"; setChoice("declined"); }
      setDraftAnalytics(choiceRef.current !== "declined");
      setEditing(true);
    }
    const refreshOnFocus = () => { if (document.visibilityState === "visible") void refreshAccountPreference(); };
    const accountTimer = accountScoped ? window.setInterval(refreshOnFocus, 30_000) : undefined;
    if (accountScoped) {
      window.addEventListener("focus", refreshOnFocus);
      window.addEventListener("online", refreshOnFocus);
      document.addEventListener("visibilitychange", refreshOnFocus);
    }
    window.addEventListener("storage", handleStorage);
    window.addEventListener(openAnalyticsSettingsEvent, openSettings);
    return () => {
      cancelled = true;
      activeRef.current = false;
      accountReadRequestRef.current += 1;
      synchronizerRef.current?.dispose();
      synchronizerRef.current = null;
      controller.abort();
      window.clearTimeout(timeout);
      if (accountTimer !== undefined) window.clearInterval(accountTimer);
      window.removeEventListener("focus", refreshOnFocus);
      window.removeEventListener("online", refreshOnFocus);
      document.removeEventListener("visibilitychange", refreshOnFocus);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener(openAnalyticsSettingsEvent, openSettings);
    };
  }, [accountKey, accountScoped, refreshAccountPreference]);

  useEffect(() => {
    if (!ready || (accountScoped && (!accountPreferenceAvailableRef.current || accountMutationRef.current))) return;
    void synchronizerRef.current!.sync({ choice, accountKey });
  }, [ready, choice, accountKey, accountScoped]);

  // Send presence only from a visible, consent-confirmed public website tab.
  // Stops immediately on consent withdrawal, sign-out, or route changes.
  useEffect(() => {
    if (!ready || !consentConfirmed || !accountKey || !isPublicWebsitePresenceRoute(pathname)) return;
    let active = true;
    const controller = new AbortController();
    const send = () => {
      if (!active || document.visibilityState !== "visible" || isDenied() ||
          !getConfirmedBrowserAnalyticsSignal() || choiceRef.current !== "granted") return;
      void fetch("/api/identity/presence", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        signal: controller.signal,
        referrerPolicy: "origin",
        headers: { Accept: "application/json" },
      }).catch(() => { /* Optional telemetry; no user-facing navigation failure. */ });
    };
    send();
    const timer = window.setInterval(send, websitePresenceHeartbeatMs);
    const onVisible = () => { if (document.visibilityState === "visible") send(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [ready, consentConfirmed, accountKey, pathname]);

  const retry = useCallback(() => {
    if (accountScoped) {
      if (accountMutationRef.current) void submitAccountChoice();
      else if (!accountPreferenceAvailableRef.current) void refreshAccountPreference();
      else if (ready) void synchronizerRef.current!.sync({ choice: choiceRef.current, accountKey }, true);
      return;
    }
    if (choiceRef.current) saveFailedRef.current = !saveChoice(choiceRef.current);
    if (ready) void synchronizerRef.current!.sync({ choice: choiceRef.current, accountKey }, true);
  }, [ready, accountKey, accountScoped, submitAccountChoice, refreshAccountPreference]);

  useEffect(() => {
    if (syncState !== "error") return;
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [retry, syncState]);

  const close = useCallback(() => {
    setEditing(false);
    setDraftAnalytics(choiceRef.current !== "declined");
  }, []);

  function openPreferences() {
    if (!accountScoped && isDenied()) { choiceRef.current = "declined"; setChoice("declined"); }
    if (accountScoped) void refreshAccountPreference();
    setDraftAnalytics(choiceRef.current !== "declined");
    setEditing(true);
  }

  function choose(nextChoice: Exclude<AnalyticsConsentChoice, null>) {
    if (accountScoped) {
      // Explicit account writes only; initialisation, focus and polling never
      // upload a browser's stale local choice to the shared account.
      if (accountMutationRef.current) { void submitAccountChoice(); return; }
      const current = accountPreferenceAvailableRef.current ? accountPreferenceRef.current : null;
      if (!current) { setSyncState("error"); void refreshAccountPreference(); return; }
      revisionRef.current += 1;
      accountMutationRef.current = { choice: nextChoice, revision: current.revision };
      setBrowserAccountAnalyticsChoice(accountKey, null);
      setBlocked("account");
      window.dispatchEvent(new CustomEvent(analyticsConsentChangedEvent, { detail: { confirmed: false } }));
      choiceRef.current = null;
      setChoice(null);
      setDraftAnalytics(nextChoice === "granted");
      setEditing(false);
      decisionPendingRef.current = true;
      setDecisionPending(true);
      void synchronizerRef.current!.sync({ choice: null, accountKey }, true);
      void submitAccountChoice();
      return;
    }
    revisionRef.current += 1;
    choiceRef.current = nextChoice;
    // This is the only place that clears a denial marker: an explicit Allow
    // click. Late network responses must never undo a newer refusal.
    setDenied(nextChoice !== "granted");
    window.dispatchEvent(new CustomEvent(analyticsConsentChangedEvent, { detail: { confirmed: false } }));
    saveFailedRef.current = !saveChoice(nextChoice);
    setChoice(nextChoice);
    setDraftAnalytics(nextChoice === "granted");
    setEditing(false);
    decisionPendingRef.current = true;
    setDecisionPending(true);
    void synchronizerRef.current!.sync({ choice: nextChoice, accountKey }, true);
  }

  // Keep first-visit decisions explicit, but permit policy access and avoid
  // blocking essential services while an explicit decision is synchronising.
  // A policy opened from preferences is read-only access, not a second consent
  // decision. The original tab keeps its unsaved draft. Footer controls remain usable.
  const readingPolicy = ready && typeof window !== "undefined" && isCookiePolicyFromPreferences(pathname, window.location.search);
  // Only a successfully read account preference may trigger first-visit consent.
  // Explicit settings and pending decision status remain accessible on read failure.
  const accountPreferenceUnavailable = accountScoped && !ready;
  const showBanner = ready && choice === null && !decisionPending && !readingPolicy;
  const isLegalPage = pathname === "/legal" || pathname?.startsWith("/legal/");
  const modal = editing || (showBanner && !isLegalPage);
  if ((!ready && !accountScoped) || (!editing && !showBanner && !decisionPending)) return null;

  return (
    <CookieConsentPresentation
      showBanner={showBanner}
      editing={editing}
      modal={modal}
      draftAnalytics={accountPreferenceUnavailable ? choice === "granted" : draftAnalytics}
      accountPreferenceUnavailable={accountPreferenceUnavailable}
      lastVerifiedChoice={choice}
      decisionPending={decisionPending}
      syncState={syncState}
      onOpen={openPreferences}
      onClose={close}
      onDraftChange={setDraftAnalytics}
      onChoose={choose}
      onRetry={retry}
    />
  );
}
