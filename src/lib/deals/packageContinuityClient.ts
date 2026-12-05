"use client";

import { packageContinuityPattern } from "./packageContinuityWire";

const storageKey = "kt:package-continuity:v1";
let currentActor: string | undefined;
let actorGeneration = 0;

export function setPackageContinuityActor(actor: string) {
  if (currentActor !== undefined && currentActor !== actor) {
    actorGeneration += 1;
    try { sessionStorage.removeItem(storageKey); } catch { /* Server ownership checks still apply. */ }
  }
  currentActor = actor;
}

export function packageContinuityGeneration() {
  return actorGeneration;
}

export function activePackageContinuity(id: string, issued?: string | null) {
  const now = Date.now();
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(storageKey) ?? "{}");
    const available: Record<string, string> = Object.create(null);
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      for (const [key, value] of Object.entries(stored).slice(-16)) {
        if (typeof value === "string" && Number(packageContinuityPattern.exec(value)?.[1]) > now) available[key] = value;
      }
    }
    if (issued && Number(packageContinuityPattern.exec(issued)?.[1]) > now) available[id] = issued;
    sessionStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(Object.entries(available).slice(-16))));
    return available[id];
  } catch { return undefined; }
}
