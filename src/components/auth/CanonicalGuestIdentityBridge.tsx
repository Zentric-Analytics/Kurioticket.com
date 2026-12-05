"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";

let pending: Promise<void> | null = null;
// Coalesce duplicate navigation/focus events only; never use the full
// credential lifetime as the renewal throttle.
let refreshAfter = 0;
let guestContext = 0;

/** Serialize bootstrap across tabs. If storage/locks are unavailable, do not
 * manufacture an alternative browser identifier or block a travel search. */
export function ensureCanonicalWebGuest() {
  if (process.env.NEXT_PUBLIC_KT_CANONICAL_GUEST_IDENTITY !== "true" || typeof window === "undefined"
      || window.location.origin !== "https://staging.kurioticket.com" || !navigator.locks) return Promise.resolve();
  if (document.visibilityState !== "visible" || refreshAfter > Date.now()) return Promise.resolve();
  if (!pending) {
    const context = guestContext;
    pending = navigator.locks.request("kt-canonical-guest-identity", async () => {
      if (context !== guestContext || document.visibilityState !== "visible" || refreshAfter > Date.now()) return;
      const response = await fetch("/api/identity/guest-identity", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return;
      const data = await response.json() as { available?: boolean; expiresAt?: string };
      const expiry = Date.parse(data.expiresAt ?? "");
      const now = Date.now();
      if (context === guestContext && data.available && Number.isFinite(expiry) && expiry > now)
        refreshAfter = now + Math.min(10_000, (expiry - now) / 2);
    }).then(() => undefined, () => undefined).finally(() => { pending = null; });
  }
  return pending;
}

export function CanonicalGuestIdentityBridge() {
  const { status } = useSession();
  const pathname = usePathname();
  const publicTravel = !!pathname && !/^\/(?:admin|api|mobile|account|legal|auth|login|register)(?:\/|$)/.test(pathname);
  useEffect(() => {
    if (status !== "unauthenticated" || !publicTravel) {
      guestContext++;
      refreshAfter = 0;
      return;
    }
    // A real foreground navigation or return can renew recognition. Do not
    // poll, run a background heartbeat, or listen to Analytics preferences.
    const onReturn = () => { void ensureCanonicalWebGuest(); };
    onReturn();
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    window.addEventListener("pageshow", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onReturn);
    };
  }, [status, publicTravel, pathname]);
  return null;
}
