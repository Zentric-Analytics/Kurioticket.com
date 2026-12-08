import { renderGuestCountryIp } from "./guestLiveCountry";
import { isIsoCountryCode, normalizeCountryCode } from "./geo/context";
import { publicVisitorIp } from "./geo/ipinfo";
import { confirmedOperatorNetwork } from "./operatorCrawlerNetwork";
import type { PublicEnvironment } from "./stagingSafety";

/** Reuse the reviewed staging ingress gate for reporting only. Its opt-in is
 * not proof of bot identity; private callers can bypass the public proxy.
 * No XFF fallback, new credentials, provider call or authorization change. */
export function botReportNetwork(request: Request, environment: PublicEnvironment): { reportedIp?: string; reportedCountry?: string | null } {
  if (environment !== "staging") return {};
  const ip = renderGuestCountryIp(request);
  if (!ip) return {};
  if (publicVisitorIp(request.headers.get("cf-connecting-ip")) !== ip) return {};
  const country = normalizeCountryCode(request.headers.get("cf-ipcountry"));
  return { reportedIp: ip, reportedCountry: isIsoCountryCode(country) ? country : null };
}

/** Positive network evidence for the exact reported address. This is never
 * a verified request, a negative verdict or a source of access permissions. */
export async function reportedCrawlerNetworkMatch(declaredName: string | null, ip: string | null | undefined) {
  if (!declaredName || !ip) return null;
  return await confirmedOperatorNetwork(declaredName, ip) ? "OFFICIAL_CRAWLER_RANGE_MATCH" : null;
}
