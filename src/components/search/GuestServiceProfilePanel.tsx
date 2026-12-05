"use client";

import { useEffect, useState } from "react";

type Profile = { id: string; expiresAt: string; searches: { id: string; type: string; origin: string | null; destination: string | null; createdAt: string }[]; handoffs: { id: string; type: string; provider: string; route: string | null; createdAt: string }[] };
const endpoint = "/api/identity/guest-service-profile";

async function readProfile(signal?: AbortSignal): Promise<{ available: boolean; profile: Profile | null }> {
  const response = await fetch(endpoint, { credentials: "same-origin", cache: "no-store", signal });
  if (!response.ok) throw new Error("Guest history unavailable");
  return response.json();
}

export function GuestServiceProfilePanel() {
  const [available, setAvailable] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void readProfile(controller.signal).then((data) => {
      if (!controller.signal.aborted) { setAvailable(data.available); setProfile(data.profile); }
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  async function change(method: "GET" | "POST" | "DELETE") {
    if (busy) return;
    setBusy(true); setError("");
    try {
      if (method !== "GET") {
        const response = await fetch(endpoint, { method, credentials: "same-origin", cache: "no-store",
          ...(method === "POST" ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify({ keepGuestSearchHistory: true }) } : {}) });
        if (!response.ok) throw new Error("Guest history update failed");
        if (method === "DELETE") setProfile(null);
      }
      const data = await readProfile();
      setAvailable(data.available); setProfile(data.profile);
    } catch { setError("Unable to update guest history. Please retry."); }
    finally { setBusy(false); }
  }

  if (!available && !profile) return null;
  return <section className="my-4 border-t border-slate-200 pt-3" aria-label="Guest search history">
    <h3 className="text-sm font-semibold text-slate-900">Guest search history</h3>
    <p className="mt-1 text-sm text-slate-600">Keep your searches and provider handoffs together on this browser for up to 90 days, independently of Analytics. Only new activity after enabling is included.</p>
    {profile ? <>
      <p className="mt-2 break-all text-xs text-slate-500">Guest reference: {profile.id} · Expires {new Date(profile.expiresAt).toLocaleDateString()}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        <button type="button" disabled={busy} onClick={() => void change("GET")} className="text-sm text-blue-700 disabled:opacity-50">Refresh history</button>
        <button type="button" disabled={busy} onClick={() => void change("DELETE")} className="text-sm text-blue-700 disabled:opacity-50">Reset guest history</button>
      </div>
      <p className="mt-1 text-xs text-slate-500">Reset removes the guest history association, not necessary operational records.</p>
      <ul className="mt-2 space-y-1 text-sm text-slate-700">
        {profile.searches.map((s) => <li key={"s"+s.id}>{s.type} · {[s.origin,s.destination].filter(Boolean).join(" → ") || "Search"} · {new Date(s.createdAt).toLocaleString()}</li>)}
        {profile.handoffs.map((h) => <li key={"h"+h.id}>{h.type} · {h.provider} · {h.route || "Provider handoff"} · {new Date(h.createdAt).toLocaleString()}</li>)}
      </ul>
    </> : available ? <button type="button" disabled={busy} onClick={() => void change("POST")} className="mt-2 text-sm text-blue-700 disabled:opacity-50">Keep my guest search history</button> : null}
    {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
  </section>;
}
