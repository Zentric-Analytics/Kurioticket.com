"use client";

import { useState } from "react";

export function AdminSearchIpReveal({ searchId, environment }: { searchId: string; environment: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const [status, setStatus] = useState<"idle" | "loading" | "unavailable">("idle");

  async function reveal() {
    if (status === "loading") return;
    setStatus("loading");
    try {
      const query = new URLSearchParams({ environment });
      const response = await fetch(`/api/admin/searches/${encodeURIComponent(searchId)}/network-ip?${query}`, {
        method: "POST", cache: "no-store",
      });
      if (!response.ok) throw new Error("Address unavailable");
      const { data } = await response.json() as { data?: { ipAddress?: string } };
      if (!data?.ipAddress) throw new Error("Address unavailable");
      setShown(data.ipAddress);
      setStatus("idle");
    } catch {
      setStatus("unavailable");
    }
  }

  return (
    <div aria-live="polite">
      {shown ? (
        <>
          <span className="break-all">{shown}</span>{" "}
          <button type="button" className="text-[#004BB8] underline" onClick={() => setShown(null)}>Hide</button>
        </>
      ) : (
        <button type="button" className="text-[#004BB8] underline disabled:opacity-60" disabled={status === "loading"} onClick={reveal}>
          {status === "loading" ? "Checking access…" : "Reveal for investigation"}
        </button>
      )}
      {status === "unavailable" ? <p className="mt-1 text-[#64748B]">Recorded public IP unavailable.</p> : null}
    </div>
  );
}
