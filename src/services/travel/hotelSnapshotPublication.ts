import { isDeepStrictEqual } from "node:util";

export const HOTEL_SNAPSHOT_CERTIFICATE_KEY = "__kurioticketHotelSnapshotCertificate";
export const HOTEL_SNAPSHOT_CERTIFICATE = "complete-v1";

/** Server-written compatibility metadata, never an ownership/authentication grant. */
export function hasHotelSnapshotCertificate(value: unknown): boolean {
  return Boolean(value && typeof value === "object" && !Array.isArray(value) && Object.hasOwn(value, HOTEL_SNAPSHOT_CERTIFICATE_KEY));
}

export function certifiedHotelSnapshotContext(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HotelSnapshotPublicationError();
  return { ...value, [HOTEL_SNAPSHOT_CERTIFICATE_KEY]: HOTEL_SNAPSHOT_CERTIFICATE };
}

export function hotelBusinessSearchContext(value: unknown): unknown {
  if (!hasHotelSnapshotCertificate(value)) return value;
  const context = { ...value as Record<string, unknown> };
  delete context[HOTEL_SNAPSHOT_CERTIFICATE_KEY];
  return context;
}

/** A failed snapshot certificate must never become individual-only success. */
export class HotelSnapshotPublicationError extends Error {
  constructor() { super("Hotel snapshot publication unavailable"); this.name = "HotelSnapshotPublicationError"; }
}

export function isHotelSnapshotResultId(value: string) {
  return /^kayak-sandbox:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}:.+$/i.test(value);
}

// Compare the JSON that PostgreSQL actually persists, independent of object
// property ordering and optional undefined fields in an in-process object.
export function sameSnapshotJson(left: unknown, right: unknown) {
  try { return isDeepStrictEqual(JSON.parse(JSON.stringify(left)), JSON.parse(JSON.stringify(right))); }
  catch { return false; }
}

/** A snapshot can grow; no already published offer may disappear or change. */
export function assertHotelSnapshotExtension(candidate: unknown[], previous: unknown[]) {
  const index = (rows: unknown[]) => {
    const offers = new Map<string, unknown>();
    for (const row of rows) {
      if (!row || typeof row !== "object" || !("id" in row) || typeof row.id !== "string" || !isHotelSnapshotResultId(row.id) || offers.has(row.id)) {
        throw new HotelSnapshotPublicationError();
      }
      offers.set(row.id, row);
    }
    return offers;
  };
  const next = index(candidate);
  for (const [id, value] of index(previous)) {
    if (!next.has(id) || !sameSnapshotJson(next.get(id), value)) throw new HotelSnapshotPublicationError();
  }
}
