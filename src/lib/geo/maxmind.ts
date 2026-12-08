import { normalizeCountryCode } from "@/lib/geo/context";
import { extractVisitorIp } from "@/lib/geo/ipinfo";
import { createLocationLookupCache } from "./locationLookupCache";

export type GeoIpLocation = {
  countryCode?: string;
  region?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
  timezone?: string;
  source: "maxmind";
  accuracyType: "ip_city_estimate";
};

type MaxMindCityResponse = {
  country?: { iso_code?: string };
  registered_country?: { iso_code?: string };
  subdivisions?: Array<{ iso_code?: string; names?: Record<string, string> }>;
  city?: { names?: Record<string, string> };
  location?: {
    latitude?: number;
    longitude?: number;
    time_zone?: string;
  };
};

const MAXMIND_CITY_ENDPOINT = "https://geoip.maxmind.com/geoip/v2.1/city";
const DEFAULT_CACHE_TTL_SECONDS = 86_400;
const MAX_CACHE_TTL_SECONDS = 604_800;

const isEnabled = () => {
  const provider = process.env.GEOIP_PROVIDER?.trim().toLowerCase();
  return process.env.MAXMIND_GEOIP_ENABLED?.trim().toLowerCase() === "true" && (!provider || provider === "maxmind");
};

const readCacheTtlSeconds = () => {
  const parsed = Number(process.env.GEOIP_CACHE_TTL_SECONDS);
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_CACHE_TTL_SECONDS;
  return Math.max(1, Math.min(Math.floor(parsed), MAX_CACHE_TTL_SECONDS));
};

const readString = (value: unknown) => (typeof value === "string" ? value.trim() : "");

const readNumber = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

const getLocalizedName = (names?: Record<string, string>) => readString(names?.en) || readString(Object.values(names || {})[0]);

const buildAuthorizationHeader = (accountId: string, licenseKey: string) => {
  const credentials = Buffer.from(`${accountId}:${licenseKey}`).toString("base64");
  return `Basic ${credentials}`;
};

const normalizeMaxMindResponse = (payload: MaxMindCityResponse): GeoIpLocation | null => {
  const countryCode = normalizeCountryCode(payload.country?.iso_code) ?? normalizeCountryCode(payload.registered_country?.iso_code);
  const region = readString(payload.subdivisions?.[0]?.iso_code) || getLocalizedName(payload.subdivisions?.[0]?.names) || undefined;
  const city = getLocalizedName(payload.city?.names) || undefined;
  const latitude = readNumber(payload.location?.latitude);
  const longitude = readNumber(payload.location?.longitude);
  const timezone = readString(payload.location?.time_zone) || undefined;

  if (!countryCode && !region && !city && typeof latitude !== "number" && typeof longitude !== "number" && !timezone) {
    return null;
  }

  return {
    countryCode,
    region,
    city,
    latitude,
    longitude,
    timezone,
    source: "maxmind",
    accuracyType: "ip_city_estimate",
  };
};

function maxMindCredentials() {
  if (!isEnabled()) return null;
  const accountId = process.env.MAXMIND_ACCOUNT_ID?.trim();
  const licenseKey = process.env.MAXMIND_LICENSE_KEY?.trim();
  return accountId && licenseKey ? { accountId, licenseKey } : null;
}

export function adminMaxMindAvailable() {
  return process.env.ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED === "true" && Boolean(maxMindCredentials());
}

type Credentials = NonNullable<ReturnType<typeof maxMindCredentials>>;
type AdminMaxMindLocation = { countryCode: string; city: string | null; subdivisionCode: string | null; subdivisionName: string | null };

function readAdminName(names: unknown): string | null {
  return names && typeof names === "object" && !Array.isArray(names)
    ? getLocalizedName(names as Record<string, string>) || null : null;
}

function normalizeAdminLocation(payload: MaxMindCityResponse): AdminMaxMindLocation | null {
  // Registration of an address block does not establish its country of use.
  const countryCode = normalizeCountryCode(readString(payload.country?.iso_code));
  if (!countryCode) return null;
  const subdivision = Array.isArray(payload.subdivisions) ? payload.subdivisions[0] : undefined;
  return {
    countryCode,
    city: readAdminName(payload.city?.names),
    subdivisionCode: readString(subdivision?.iso_code) || null,
    subdivisionName: readAdminName(subdivision?.names),
  };
}

function rateLimitBackoffMs(retryAfter: string | null) {
  if (!retryAfter) return 60_000;
  const elapsed = /^\d{1,9}$/.test(retryAfter) ? Number(retryAfter) * 1000 : Date.parse(retryAfter) - Date.now();
  return Number.isFinite(elapsed) ? Math.max(1000, Math.min(300_000, elapsed)) : 60_000;
}

function maxMindLookup<T>(credentials: Credentials, normalize: (payload: MaxMindCityResponse) => T | null) {
  return async (ip: string, signal: AbortSignal) => {
    const response = await fetch(`${MAXMIND_CITY_ENDPOINT}/${encodeURIComponent(ip)}`, {
      method: "GET",
      headers: {
        Accept: "application/json",
        Authorization: buildAuthorizationHeader(credentials.accountId, credentials.licenseKey),
      },
      redirect: "error",
      cache: "no-store",
      signal,
    });
    if (response.status === 429) {
      return { value: null, outcome: "rate-limited" as const, backoffMs: rateLimitBackoffMs(response.headers.get("Retry-After")) };
    }
    if (response.status === 401 || response.status === 402 || response.status === 403) {
      return { value: null, outcome: "failure" as const, backoffMs: 60_000 };
    }
    if (!response.ok) {
      return { value: null, outcome: response.status === 404 ? "not-found" as const : "failure" as const };
    }
    const payload = await response.json();
    const value = payload && typeof payload === "object" && !Array.isArray(payload) ? normalize(payload) : null;
    return { value, outcome: value === null ? "not-found" as const : "success" as const };
  };
}

// Admin enrichment has its own smaller deadline and budget so it cannot
// occupy the origin suggestion cache or the customer request slots.
const flightOriginCache = createLocationLookupCache<GeoIpLocation>({
  maxEntries: 4096, maxPending: 16, maxRequests: 240, deadlineMs: 3000,
  positiveTtlMs: () => readCacheTtlSeconds() * 1000, negativeTtlMs: 5000,
});
const adminLocationCache = createLocationLookupCache<AdminMaxMindLocation>({
  maxEntries: 2048, maxPending: 4, maxRequests: 30, deadlineMs: 800,
  positiveTtlMs: () => Math.min(readCacheTtlSeconds() * 1000, 300_000),
  negativeTtlMs: 15_000, diagnostics: "maxmind-admin",
});

export const resolveMaxMindGeoIpLocation = async (visitorIp?: string | null): Promise<GeoIpLocation | null> => {
  const credentials = maxMindCredentials();
  return credentials && visitorIp ? flightOriginCache(visitorIp, maxMindLookup(credentials, normalizeMaxMindResponse)) : null;
};

export async function resolveAdminMaxMindLocation(visitorIp: string): Promise<AdminMaxMindLocation | null> {
  if (process.env.ADMIN_NETWORK_LOCATION_MAXMIND_ENABLED !== "true") return null;
  const credentials = maxMindCredentials();
  if (!credentials) return null;
  return adminLocationCache(visitorIp, maxMindLookup(credentials, normalizeAdminLocation));
}

export const resolveMaxMindGeoIpLocationForRequest = (request: Request) =>
  resolveMaxMindGeoIpLocation(extractVisitorIp(request.headers));
