import { countryCodeToCountryName, isIsoCountryCode, normalizeCountryCode } from "./geo/context";

type LocationSource = "edge" | "maxmind" | "ipinfo-lite" | "edge-maxmind";

export type NetworkLocationObservation = {
  version: 1;
  countryCode: string;
  city: string | null;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  observedAt: string;
  resolvedAt: string | null;
  source: LocationSource;
  precision: "country" | "subdivision" | "city";
  accuracy: "approximate-ip";
};

export const approximateNetworkLocationLabel = "Approximate IP-based location";

export function networkLocationTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const time = new Date(value);
  return Number.isFinite(+time) && time.toISOString() === value ? value : null;
}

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
  source: LocationSource;
}): NetworkLocationObservation | null {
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

export function readNetworkLocationObservation(value: unknown): NetworkLocationObservation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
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

export function networkGeographyKey(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function formatNetworkLocation(value: NetworkLocationObservation | null | undefined): string | null {
  const observation = readNetworkLocationObservation(value);
  if (!observation) return null;
  const parts = [observation.city, observation.subdivisionName, countryCodeToCountryName(observation.countryCode)];
  const distinct = new Map<string, string>();
  for (const part of parts) {
    if (part && !distinct.has(networkGeographyKey(part))) distinct.set(networkGeographyKey(part), part);
  }
  return [...distinct.values()].join(", ") || null;
}
