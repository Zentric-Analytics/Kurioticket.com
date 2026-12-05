"use client";

import { packageContinuityPattern } from "@/lib/resultHandoffAuthorizationWire";
import { browserTravelOwnerMarker } from "../operationalHandoffProofClient";

const storageKey = "kt:package-continuity:v1";
const ownerKey = "kt:package-continuity-owner:v1";
let currentActor: string | undefined;
let actorGeneration = 0;

export function setPackageContinuityActor(actor: string) {
  if (currentActor === actor) return;
  let marker = browserTravelOwnerMarker(actor, null);
  let previousMarker: string | null | undefined;
  try {
    marker = browserTravelOwnerMarker(actor, sessionStorage);
    previousMarker = sessionStorage.getItem(ownerKey);
  } catch { /* The mounted actor still applies. */ }
  if (currentActor !== undefined || (previousMarker && previousMarker !== marker)) {
    actorGeneration += 1;
    try { sessionStorage.removeItem(storageKey); } catch { /* Server ownership checks still apply. */ }
  }
  currentActor = actor;
  try { sessionStorage.setItem(ownerKey, marker); } catch { /* Server ownership checks still apply. */ }
}

export function clearPackageContinuity() {
  actorGeneration += 1;
  currentActor = undefined;
  try {
    sessionStorage.removeItem(storageKey);
    sessionStorage.removeItem(ownerKey);
  } catch { /* A blocked storage write must not interrupt sign-out. */ }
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
