import { hash } from "fast-sha256";
import type { OperationalHandoffProduct } from "./operationalHandoffContext";
import { readResultHandoffAuthorization, resultHandoffTransferStorageKey } from "./resultHandoffAuthorizationWire";

const key = "kt:handoff-proof:v1";
const resultKey = "kt:handoff-proof:v2";
const ownerKey = "kt:handoff-owner:v1";
const ownerSaltKey = "kt:handoff-owner-salt:v1";
export const browserHandoffProofClearEvent = "kt:handoff-proof-clear";
const maximumAgeMs = 60 * 60_000;
const maximumSearches = 12;
const proofFormat = /^[A-Za-z0-9_-]{43}$/;
const products = new Set<OperationalHandoffProduct>(["flight", "hotel", "car"]);

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;
type ProofResponse = { correlationProof?: unknown; correlationProofExpiresAt?: unknown; resultHandoffAuthorization?: unknown; resultHandoffAuthorizationExpiresAt?: unknown };
type Result = { id: string; sandboxDisplayOnly?: boolean };
type Entry = {
  product: OperationalHandoffProduct;
  ids: string[];
  proof: string;
  expiresAt: number;
  account: boolean;
};
type ResultEntry = Omit<Entry, "account"> & { owner: string };

export type CaptureOperationalHandoffProof = (product: OperationalHandoffProduct, results: readonly Result[], response: ProofResponse) => void;

function browserStorage(): Storage | null {
  try { return typeof window === "undefined" ? null : window.sessionStorage; }
  catch { return null; }
}

function hex(values: Uint8Array) {
  return Array.from(values, value => value.toString(16).padStart(2, "0")).join("");
}

/** A tab-local partition marker. The server still verifies the actual owner. */
export function browserTravelOwnerMarker(actor: string, storage = browserStorage()) {
  if (actor === "guest") return actor;
  let salt = "";
  try {
    if (storage) {
      salt = storage.getItem(ownerSaltKey) ?? "";
      if (!salt) {
        salt = hex(crypto.getRandomValues(new Uint8Array(16)));
        storage.setItem(ownerSaltKey, salt);
      }
    }
  } catch { salt = ""; }
  return hex(hash(new TextEncoder().encode(JSON.stringify([salt, actor]))));
}

export function clearBrowserHandoffProofs(storage = browserStorage()) {
  try {
    for (const item of [key, resultKey, ownerKey, ownerSaltKey, resultHandoffTransferStorageKey]) storage?.removeItem(item);
  } catch { /* A blocked storage write must not interrupt sign-out. */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(browserHandoffProofClearEvent));
}

function validEntry(value: unknown, now: number): value is Entry {
  if (!value || typeof value !== "object") return false;
  const entry = value as Partial<Entry>;
  return entry.product !== undefined && products.has(entry.product)
    && Array.isArray(entry.ids) && entry.ids.length > 0 && entry.ids.every(id => typeof id === "string" && id.length > 0)
    && typeof entry.proof === "string" && proofFormat.test(entry.proof)
    && typeof entry.expiresAt === "number" && Number.isSafeInteger(entry.expiresAt)
    && entry.expiresAt > now && entry.expiresAt <= now + maximumAgeMs
    && typeof entry.account === "boolean";
}

function validResultEntry(value: unknown, now: number): value is ResultEntry {
  if (!value || typeof value !== "object") return false;
  const { product, ids, proof, expiresAt, owner } = value as Partial<ResultEntry>;
  return product !== undefined && products.has(product) && typeof owner === "string"
    && Array.isArray(ids) && ids.length > 0 && ids.every(id => typeof id === "string" && id.length > 0 && id.length <= 4096)
    && typeof expiresAt === "number" && expiresAt > now
    && Boolean(readResultHandoffAuthorization({ resultHandoffAuthorization: proof, resultHandoffAuthorizationExpiresAt: expiresAt }));
}

/** Retain only the proofs of recently published results in this tab. The
 * server independently verifies ownership, offer membership and expiry. */
export function createOperationalHandoffProofClient(now = Date.now, getStorage = browserStorage) {
  let actor: string | null = null;
  let lastActor: string | null = null;
  let ownerMarker: string | null = null;
  let generation = 0;
  let entries: Entry[] = [];
  let resultEntries: ResultEntry[] = [];

  function persist() {
    try {
      const storage = getStorage();
      if (entries.length) storage?.setItem(key, JSON.stringify(entries));
      else storage?.removeItem(key);
      if (resultEntries.length) storage?.setItem(resultKey, JSON.stringify(resultEntries));
      else storage?.removeItem(resultKey);
    } catch { /* The active tab can still use its in-memory proof. */ }
  }

  function prune() {
    const at = now();
    const current = entries.filter(entry => entry.expiresAt > at);
    const currentResults = resultEntries.filter(entry => entry.expiresAt > at);
    if (current.length !== entries.length || currentResults.length !== resultEntries.length) {
      entries = current;
      resultEntries = currentResults;
      persist();
    }
  }

  function rememberResult(entry: ResultEntry) {
    const ids = new Set(entry.ids);
    resultEntries = resultEntries.flatMap(previous => {
      if (previous.product !== entry.product) return [previous];
      const remaining = previous.ids.filter(id => !ids.has(id));
      return remaining.length === previous.ids.length ? [previous] : remaining.length ? [{ ...previous, ids: remaining }] : [];
    });
    resultEntries = [...resultEntries, entry].slice(-maximumSearches);
  }

  function restoreResults(owner: string) {
    try {
      const storage = getStorage();
      const stored: unknown = JSON.parse(storage?.getItem(resultKey) ?? "null");
      resultEntries = Array.isArray(stored)
        ? stored.slice(-maximumSearches).filter(entry => validResultEntry(entry, now()) && (entry.owner === owner || entry.owner === "guest"))
        : [];
      const rawTransfer = storage?.getItem(resultHandoffTransferStorageKey);
      if (!rawTransfer) return;
      storage?.removeItem(resultHandoffTransferStorageKey);
      const transfer = JSON.parse(rawTransfer);
      const authorization = readResultHandoffAuthorization(transfer);
      const entry = { ...authorization, product: transfer?.product, ids: transfer?.resultIds, owner };
      if (validResultEntry(entry, now())) rememberResult(entry);
    } catch { /* A missing or malformed transfer cannot establish ownership. */ }
  }

  return {
    setActor(next: string | null) {
      if (actor === next) return;
      actor = next;
      if (!next) return; // Auth status is refreshing. Do not send a proof during it.
      let storage: Storage | null = null;
      let previousSalt: string | null | undefined;
      try {
        storage = getStorage();
        previousSalt = storage?.getItem(ownerSaltKey);
      } catch { /* In-memory state still applies. */ }
      if (lastActor !== next || !ownerMarker) ownerMarker = browserTravelOwnerMarker(next, storage);
      if (!lastActor) {
        let mayRestore = false;
        try {
          const previousOwner = storage?.getItem(ownerKey);
          mayRestore = !previousOwner || Boolean(previousSalt) && previousOwner === ownerMarker;
          if (mayRestore) {
            const stored: unknown = JSON.parse(storage?.getItem(key) ?? "null");
            entries = Array.isArray(stored)
              ? stored.slice(-maximumSearches).filter(entry => validEntry(entry, now()) && (next !== "guest" || !entry.account))
              : [];
          } else {
            storage?.removeItem(resultHandoffTransferStorageKey);
          }
        } catch { entries = []; }
        if (mayRestore) restoreResults(ownerMarker);
        persist();
      } else if (lastActor !== next) {
        generation += 1;
        if (lastActor !== "guest") {
          entries = [];
          resultEntries = [];
          persist();
        }
        // Signing in can preserve guest proof. The server still requires
        // independently verified continuity to use it as a registered user.
      }
      lastActor = next;
      // A hard navigation on sign-out must not make the last registered tab
      // look like a new guest tab that may carry an earlier guest's grant.
      try {
        if (next === "guest") {
          storage?.removeItem(ownerKey);
          storage?.removeItem(ownerSaltKey);
        } else storage?.setItem(ownerKey, ownerMarker);
      } catch { /* A private browsing policy may leave only in-memory state. */ }
    },

    clear() {
      actor = null;
      ownerMarker = null;
      generation += 1;
      entries = [];
      resultEntries = [];
    },

    capture(): CaptureOperationalHandoffProof {
      const initiatedBy = actor ?? lastActor;
      const capturedGeneration = generation;
      return (product, results, response) => {
        if (!actor || (initiatedBy && initiatedBy !== actor) || generation !== capturedGeneration) return;
        const ids = [...new Set(results.flatMap(result => typeof result?.id === "string" && result.id && !result.sandboxDisplayOnly ? [result.id] : []))];
        const receivedAt = now();
        const { correlationProof, correlationProofExpiresAt } = response;
        const entry = {
          product,
          ids,
          proof: correlationProof,
          expiresAt: typeof correlationProofExpiresAt === "number" && Number.isSafeInteger(correlationProofExpiresAt)
            ? Math.min(correlationProofExpiresAt, receivedAt + maximumAgeMs) : undefined,
          account: actor !== "guest",
        };
        prune();
        const result = readResultHandoffAuthorization(response);
        const resultEntry = result && { ...result, product, ids, owner: ownerMarker };
        if (!validEntry(entry, receivedAt) && !validResultEntry(resultEntry, receivedAt)) return;
        if (validEntry(entry, receivedAt)) {
          entries = [...entries.filter(previous => previous.product !== product || previous.proof !== entry.proof), entry].slice(-maximumSearches);
        }
        if (validResultEntry(resultEntry, receivedAt)) rememberResult(resultEntry);
        persist();
      };
    },

    prepare(product: OperationalHandoffProduct, resultId: string): () => string | undefined {
      const owner = actor;
      const preparedGeneration = generation;
      prune();
      const findProof = () => {
        const matches = entries.filter(entry => entry.product === product && entry.ids.includes(resultId));
        return matches.length === 1 ? matches[0] : undefined;
      };
      const match = findProof();
      return () => {
        prune();
        return owner && owner === actor && generation === preparedGeneration && match && findProof() === match
          ? match.proof : undefined;
      };
    },

    prepareResultAuthorization(product: OperationalHandoffProduct, resultId: string) {
      const owner = actor;
      const preparedOwnerMarker = ownerMarker;
      const preparedGeneration = generation;
      return () => {
        prune();
        if (!owner || owner !== actor || generation !== preparedGeneration) return;
        return resultEntries.find(entry => entry.product === product && entry.ids.includes(resultId)
          && (entry.owner === preparedOwnerMarker || entry.owner === "guest"))?.proof;
      };
    },
  };
}
