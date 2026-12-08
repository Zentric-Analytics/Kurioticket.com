import { countryCodeToCountryName, isIsoCountryCode } from "./geo/context";

export type NetworkLocationIngress = "authenticated-edge" | "verified-render";
type LegacyLocationSource = "edge" | "maxmind" | "ipinfo-lite" | "edge-maxmind";

export type LegacyNetworkLocationObservation = {
  version: 1;
  countryCode: string;
  city: string | null;
  subdivisionCode: string | null;
  subdivisionName: string | null;
  observedAt: string;
  resolvedAt: string | null;
  source: LegacyLocationSource;
  precision: "country" | "subdivision" | "city";
  accuracy: "approximate-ip";
};

export type NetworkLocationObservationV2 = {
  version: 2;
  countryCode: string | null;
  observedAt: string;
  resolvedAt: string | null;
  ingress: NetworkLocationIngress;
  source: "ipinfo-lite" | null;
};

/** This shape is safe to pass to Admin UI consumers without disclosing the IP. */
export type NetworkLocationObservation = LegacyNetworkLocationObservation | NetworkLocationObservationV2;

export const approximateNetworkLocationLabel = "Approximate IP-based country";

export function networkLocationTimestamp(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const time = new Date(value);
  return Number.isFinite(+time) && time.toISOString() === value ? value : null;
}

export function formatNetworkLocation(value: NetworkLocationObservation | null | undefined): string | null {
  return value && isIsoCountryCode(value.countryCode) ? countryCodeToCountryName(value.countryCode) ?? null : null;
}
