"use client";

import { useEffect } from "react";
import { useSession } from "next-auth/react";
import { usePathname } from "next/navigation";

let pending: Promise<void> | null = null;
let verifiedUntil = 0;

/** Serialize bootstrap across tabs. If storage/locks are unavailable, do not
 * manufacture an alternative browser identifier or block a travel search. */
export function ensureCanonicalWebGuest() {
  if (process.env.NEXT_PUBLIC_KT_CANONICAL_GUEST_IDENTITY !== "true" || typeof window === "undefined"
      || window.location.origin !== "https://staging.kurioticket.com" || !navigator.locks) return Promise.resolve();
  if (verifiedUntil > Date.now()) return Promise.resolve();
  if (!pending) {
    pending = navigator.locks.request("kt-canonical-guest-identity", async () => {
      if (verifiedUntil > Date.now()) return;
      const response = await fetch("/api/identity/guest-identity", {
        method: "POST", credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) return;
      const data = await response.json() as { available?: boolean; expiresAt?: string };
      const expiry = Date.parse(data.expiresAt ?? "");
      if (data.available && Number.isFinite(expiry) && expiry > Date.now()) verifiedUntil = expiry;
    }).then(() => undefined, () => undefined).finally(() => { pending = null; });
  }
  return pending;
}

export function CanonicalGuestIdentityBridge() {
  const { status } = useSession();
  const pathname = usePathname();
  const publicTravel = !!pathname && !/^\/(?:admin|api|mobile|account|legal|auth|login|register)(?:\/|$)/.test(pathname);
  useEffect(() => {
    if (status === "unauthenticated" && publicTravel) void ensureCanonicalWebGuest();
    else verifiedUntil = 0;
  }, [status, publicTravel]);
  return null;
}
