"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import type { AdminNetworkIpReference } from "@/lib/adminNetworkIpReference";
import { networkLocationTimestamp } from "@/lib/networkLocationPresentation";
import type { PublicEnvironment } from "@/lib/stagingSafety";

const IpInvestigationAccess = createContext<{ allowed: boolean; environment?: PublicEnvironment }>({ allowed: false });

export function AdminNetworkIpAccess({ allowed, environment, children }: {
  allowed: boolean; environment?: PublicEnvironment; children: ReactNode;
}) {
  return <IpInvestigationAccess.Provider value={{ allowed, environment }}>{children}</IpInvestigationAccess.Provider>;
}

function IpReveal({ reference }: { reference: AdminNetworkIpReference }) {
  const [address, setAddress] = useState<{ value: string; expiresAt: number | null } | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "unavailable">("idle");

  useEffect(() => {
    const expiresAt = address?.expiresAt;
    if (expiresAt == null) return;
    const expire = () => { if (Date.now() >= expiresAt) setAddress(null); };
    const timer = window.setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    document.addEventListener("visibilitychange", expire);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", expire);
    };
  }, [address]);

  async function reveal() {
    if (status === "loading") return;
    setStatus("loading");
    try {
      const query = new URLSearchParams();
      if (reference.environment) query.set("environment", reference.environment);
      if (reference.observedAt) query.set("observedAt", reference.observedAt);
      if (reference.stage) query.set("stage", reference.stage);
      const response = await fetch(`/api/admin/network-ip/${encodeURIComponent(reference.kind)}/${encodeURIComponent(reference.id)}?${query}`, {
        method: "POST", credentials: "same-origin", cache: "no-store",
      });
      if (!response.ok) throw new Error("IP address unavailable");
      const result = await response.json() as { data?: { ipAddress?: unknown; expiresAt?: unknown } };
      if (typeof result.data?.ipAddress !== "string" || !result.data.ipAddress) throw new Error("IP address unavailable");
      const live = reference.kind === "live-account" || reference.kind === "live-guest";
      const expiry = live ? networkLocationTimestamp(result.data.expiresAt) : null;
      const expiresAt = expiry ? Date.parse(expiry) : null;
      if (live && (expiresAt === null || expiresAt <= Date.now())) throw new Error("IP address unavailable");
      setAddress({ value: result.data.ipAddress, expiresAt });
      setStatus("idle");
    } catch {
      setStatus("unavailable");
    }
  }

  return <span aria-live="polite">
    {address ? <>
      <span className="break-all">{address.value}</span>{" "}
      <button type="button" aria-label="Hide IP address" className="text-[#004BB8] underline" onClick={() => setAddress(null)}>Hide</button>
    </> : <>
      <button type="button" aria-label={status === "loading" ? "Checking IP address access" : "Reveal IP address"}
        className="text-[#004BB8] underline disabled:opacity-60" disabled={status === "loading"} onClick={reveal}>
        {status === "loading" ? "Checking access…" : "Reveal"}
      </button>
      {status === "unavailable" ? <span className="block text-[#64748B]">IP address unavailable.</span> : null}
    </>}
  </span>;
}

export function AdminIpAddressField({ reference, definition = false }: {
  reference?: AdminNetworkIpReference | null;
  definition?: boolean;
}) {
  const access = useContext(IpInvestigationAccess);
  if (!access.allowed || (access.environment && reference?.environment && access.environment !== reference.environment)) return null;
  const value = reference ? <IpReveal
    key={JSON.stringify([reference.kind, reference.id, reference.observedAt, reference.stage, reference.environment])}
    reference={reference}/> : "Unavailable";
  return definition ? <div className="min-w-0">
    <dt className="text-[12px] text-[#64748B]">IP Address</dt>
    <dd className="min-w-0 break-words text-[#475569]">{value}</dd>
  </div> : <span className="block min-w-0 break-words">
    <span className="font-medium">IP Address: </span>{value}
  </span>;
}
