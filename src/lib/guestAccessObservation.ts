import { pageViewDevicePlatform } from "./adminDevicePlatform";
import { sessionDeviceObservation } from "./sessionDeviceObservation";
import { countryCodeToCountryName, countryNameToCountryCode, isIsoCountryCode, normalizeCountryCode } from "./geo/context";
import { formatNetworkLocation, readNetworkLocationObservation } from "./networkLocationObservation";

/** The caller must hold the existing consented, unlinked visitor row lock.
 * Only coarse fields already supported by the session observation helper;
 * never store a raw user agent, IP, unique device ID, or new cookie. */
export function consentedGuestAccessObservation(request: Request, platform: string, transport: "web" | "native") {
  const key = pageViewDevicePlatform(platform, transport);
  if (key === "web" || key === "native" || key === "unknown") return undefined;
  const source = key === "desktop" ? "desktop_web" : key === "mobile" ? "mobile_web" : key;
  // Without a real browser header do not fabricate a browser/device description.
  if (transport === "web" && !request.headers.get("user-agent")) return undefined;
  const { deviceLabel, browser, os } = sessionDeviceObservation(request, source);
  return { version: 1, deviceLabel, browser, os };
}

/** Read only bounded, allowlisted descriptions, never arbitrary JSON. */
export function safeGuestDeviceDescription(value: unknown, field: "deviceLabel" | "browser" | "os" | "locationLabel"): string | null {
  if (typeof value !== "string" || value.length > 100) return null;
  if (field === "deviceLabel") return /^(?:Mobile device|Desktop device|iOS device|Android device|Android phone|iPad|iPhone|Windows computer|Mac|Linux computer)$/.test(value) ? value : null;
  if (field === "browser") return /^(?:Edge|Firefox|Chrome|Opera|Safari|Samsung Internet) \d{1,6}$/.test(value) ? value : null;
  if (field === "os") return /^(?:Android|iOS|Windows|macOS|Linux)$/.test(value) ? value : null;
  return /^[\p{L}\p{M} .,'’()&-]{2,100}$/u.test(value) ? value : null;
}

type GuestAccessLocationEvidence = {
  guestSource?: string | null;
  evidence?: string | null;
  locationLabel?: unknown;
  networkLocation?: unknown;
  recordedCountryCode?: unknown;
};

/** Project the exact event's geography. Legacy labels remain readable. */
export function projectGuestAccessLocation(row: GuestAccessLocationEvidence, now?: Date) {
  const eligible = row.guestSource === "consented" || row.guestSource === "operational";
  const observation = eligible && (row.evidence === "search" || row.evidence === "handoff" ||
    (row.guestSource === "consented" && row.evidence === "page"))
    ? readNetworkLocationObservation(row.networkLocation) : null;
  if (observation) {
    const observedAt = new Date(observation.observedAt);
    if (!now || +observedAt <= +now) {
      const label = formatNetworkLocation(observation);
      if (label) return { label, observedAt };
    }
  }

  const label = legacyGuestAccessLocation(row);
  return label ? { label, observedAt: null } : null;
}

export function recordedGuestAccessLocation(row: GuestAccessLocationEvidence): string | null {
  return projectGuestAccessLocation(row)?.label ?? null;
}

function legacyGuestAccessLocation(row: GuestAccessLocationEvidence): string | null {
  if (row.guestSource === "consented" && row.evidence === "page") {
    const label = safeGuestDeviceDescription(row.locationLabel, "locationLabel");
    if (!label) return null;
    // Page observations are saved as a country or "city, country". Reject
    // arbitrary descriptions and unknown country codes rather than guessing.
    const country = countryNameToCountryCode(label) ?? countryNameToCountryCode(label.split(", ").at(-1));
    return isIsoCountryCode(country) ? label : null;
  }
  if ((row.guestSource !== "operational" && row.guestSource !== "consented") || row.evidence !== "search" ||
      typeof row.recordedCountryCode !== "string") return null;
  const code = normalizeCountryCode(row.recordedCountryCode);
  return code && isIsoCountryCode(code) ? countryCodeToCountryName(code) ?? null : null;
}

export type RecordedGuestLocation = { label: string; at: Date; observedAt: Date | null };

/** A historical location belongs to one actual access observation. Its date
 * must remain visible; never represent it as the current heartbeat country. */
export function recordedGuestLocationSummary(
  row: Parameters<typeof recordedGuestAccessLocation>[0] & { at?: unknown },
  now: Date,
): RecordedGuestLocation | null {
  const location = projectGuestAccessLocation(row, now);
  return location && row.at instanceof Date && Number.isFinite(+row.at) && +row.at <= +now
    ? { label: location.label, at: location.observedAt ?? row.at, observedAt: location.observedAt } : null;
}
