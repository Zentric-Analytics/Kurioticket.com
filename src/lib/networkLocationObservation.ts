import { isIP } from "node:net";
import { publicCloudflareVisitorIp } from "./botEdge";
import { isIsoCountryCode, normalizeCountryCode } from "./geo/context";
import {
  networkLocationTimestamp,
  type LegacyNetworkLocationObservation,
  type NetworkLocationObservation,
  type NetworkLocationObservationV2,
} from "./networkLocationPresentation";

export { approximateNetworkLocationLabel, formatNetworkLocation, networkLocationTimestamp } from "./networkLocationPresentation";
export type { NetworkLocationIngress, NetworkLocationObservation } from "./networkLocationPresentation";

export type StoredNetworkLocationObservationV2 = NetworkLocationObservationV2 & { publicIp: string };
export type StoredNetworkLocationObservation = LegacyNetworkLocationObservation | StoredNetworkLocationObservationV2;

function geographicName(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 160 || /[\p{Cc}\p{Cf}]/u.test(value)) return null;
  const name = value.trim().normalize("NFC").replace(/\s+/gu, " ");
  return name.length <= 80 && /\p{L}/u.test(name) && /^[\p{L}\p{M}\p{N} .'’()&-]+$/u.test(name) ? name : null;
}

function readSubdivision(value: unknown, countryCode: string) {
  if (typeof value !== "string" || value.length > 12) return { code: null, countryConflict: false };
  const code = value.trim().toUpperCase();
  const explicit = /^([A-Z]{2})-([A-Z0-9]{1,3})$/.exec(code);
  if (explicit && explicit[1] !== countryCode) return { code: null, countryConflict: true };
  const qualified = explicit ? code : /^[A-Z0-9]{1,3}$/.test(code) ? countryCode + "-" + code : null;
  return { code: qualified, countryConflict: false };
}

export function createNetworkLocationObservation(input: {
  countryCode: unknown;
  city?: unknown;
  subdivisionCode?: unknown;
  subdivisionName?: unknown;
  observedAt: string;
  resolvedAt?: string | null;
  source: LegacyNetworkLocationObservation["source"];
}): LegacyNetworkLocationObservation | null {
  if (typeof input.countryCode !== "string" || input.countryCode.length > 4) return null;
  const countryCode = normalizeCountryCode(input.countryCode);
  const observedAt = networkLocationTimestamp(input.observedAt);
  const resolvedAt = networkLocationTimestamp(input.resolvedAt);
  if (!countryCode || !isIsoCountryCode(countryCode) || !observedAt) return null;
  if (input.source === "edge" ? input.resolvedAt != null : !resolvedAt || resolvedAt < observedAt) return null;

  const city = input.source === "ipinfo-lite" ? null : geographicName(input.city);
  const subdivision = readSubdivision(input.subdivisionCode, countryCode);
  const subdivisionCode = input.source === "ipinfo-lite" ? null : subdivision.code;
  // A subdivision explicitly qualified to another country cannot vouch for its name.
  const subdivisionName = input.source === "ipinfo-lite" || subdivision.countryConflict
    ? null : geographicName(input.subdivisionName);
  return {
    version: 1,
    countryCode,
    city,
    subdivisionCode,
    subdivisionName,
    observedAt,
    resolvedAt,
    source: input.source,
    precision: city ? "city" : subdivisionName || subdivisionCode ? "subdivision" : "country",
    accuracy: "approximate-ip",
  };
}

function legacyObservation(record: Record<string, unknown>): LegacyNetworkLocationObservation | null {
  const { source } = record;
  if (record.version !== 1 || record.accuracy !== "approximate-ip" ||
    (source !== "edge" && source !== "maxmind" && source !== "ipinfo-lite" && source !== "edge-maxmind")) return null;
  if (typeof record.observedAt !== "string" || (record.resolvedAt !== null && typeof record.resolvedAt !== "string")) return null;
  const observation = createNetworkLocationObservation({
    countryCode: record.countryCode, city: record.city,
    subdivisionCode: record.subdivisionCode, subdivisionName: record.subdivisionName,
    observedAt: record.observedAt, resolvedAt: record.resolvedAt, source,
  });
  return observation?.precision === record.precision ? observation : null;
}

function countryObservation(record: Record<string, unknown>): NetworkLocationObservationV2 | null {
  const { ingress, source } = record;
  if (record.version !== 2 || (ingress !== "authenticated-edge" && ingress !== "verified-render")) return null;
  const observedAt = networkLocationTimestamp(record.observedAt);
  if (!observedAt) return null;
  if (source === null && record.countryCode === null && record.resolvedAt === null) {
    return { version: 2, countryCode: null, observedAt, resolvedAt: null, source, ingress };
  }
  const resolvedAt = networkLocationTimestamp(record.resolvedAt);
  const countryCode = typeof record.countryCode === "string" ? normalizeCountryCode(record.countryCode) : undefined;
  if (source !== "ipinfo-lite" || !resolvedAt || resolvedAt < observedAt || !countryCode || !isIsoCountryCode(countryCode)) return null;
  return { version: 2, countryCode, observedAt, resolvedAt, source, ingress };
}

function readRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

/** Use on the server at persistence and permission-controlled read boundaries. */
export function readStoredNetworkLocationObservation(value: unknown): StoredNetworkLocationObservation | null {
  const record = readRecord(value);
  if (!record) return null;
  if (record.version === 1) return legacyObservation(record);
  const observation = countryObservation(record);
  const { publicIp } = record;
  return observation && typeof publicIp === "string" && isIP(publicIp) && publicCloudflareVisitorIp(publicIp)
    ? { ...observation, publicIp } : null;
}

export function createStoredNetworkLocationObservation(input: Omit<StoredNetworkLocationObservationV2, "version">) {
  const stored = readStoredNetworkLocationObservation({ ...input, version: 2 });
  return stored?.version === 2 ? stored : null;
}

export function readNetworkLocationObservation(value: unknown): NetworkLocationObservation | null {
  const record = readRecord(value);
  if (!record) return null;
  if (record.version === 1) {
    const legacy = legacyObservation(record);
    return legacy ? { ...legacy, city: null, subdivisionCode: null, subdivisionName: null, precision: "country" } : null;
  }
  if (Object.hasOwn(record, "publicIp") && !readStoredNetworkLocationObservation(record)) return null;
  return countryObservation(record);
}

export function networkLocationRecordedIp(value: unknown): string | null {
  const stored = readStoredNetworkLocationObservation(value);
  return stored?.version === 2 ? stored.publicIp : null;
}

export function networkLocationForStorage(value: unknown, retainPublicIp: boolean): StoredNetworkLocationObservation | null {
  const stored = readStoredNetworkLocationObservation(value);
  if (!stored || stored.version === 1 || retainPublicIp) return stored;
  if (!stored.countryCode || !stored.source) return null;
  return createNetworkLocationObservation({ countryCode: stored.countryCode, observedAt: stored.observedAt,
    resolvedAt: stored.resolvedAt, source: stored.source });
}
