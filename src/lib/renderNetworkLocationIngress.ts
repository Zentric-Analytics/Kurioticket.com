import { isIP } from "node:net";
import { publicCloudflareVisitorIp } from "./botEdge";

const stagingServiceId = "srv-dabmo50jo6nc73881d60";
const stagingOrigin = "https://staging.kurioticket.com";
const stagingRenderOrigin = "https://kurioticket-web-staging.onrender.com";
const nextBindHosts = new Set(["localhost", "127.0.0.1", "0.0.0.0", "[::]", "[::1]"]);
const locationPostPaths = new Set([
  "/api/identity/online-presence",
  "/api/mobile/v1/presence",
  "/api/activity/page-views",
  "/api/flights/search",
  "/api/hotels/search",
  "/api/cars/search",
  "/api/packages/search",
  "/api/mobile/v1/hotels/progressive",
  "/api/redirect",
  "/api/cars/handoff",
]);

function stagingConfigurationUrl(value: string | undefined) {
  try {
    const url = new URL(value ?? "");
    return url.origin === stagingOrigin && url.pathname === "/" &&
      !url.username && !url.password && !url.search && !url.hash;
  } catch {
    return false;
  }
}

function eligibleLocationUrl(value: string) {
  try {
    const url = new URL(value);
    const nextBindUrl = (url.protocol === "http:" || url.protocol === "https:") && nextBindHosts.has(url.hostname);
    return !url.username && !url.password && !url.hash && locationPostPaths.has(url.pathname) &&
      (nextBindUrl || url.origin === stagingOrigin || url.origin === stagingRenderOrigin);
  } catch {
    return false;
  }
}

/**
 * The Render public proxy supplies the address. A Render private connection can
 * supply arbitrary headers. Only allow this path after explicit operational
 * approval of the entire reachable staging workspace and private request paths.
 * The process identity, URL and trace checks restrict scope and cannot distinguish
 * private from public traffic. This gate grants no guest-country or bot trust.
 * A service-wide edge requirement also closes the Render fallback.
 */
export function verifiedStagingRenderLocationIp(request: Request): string | null {
  if (process.env.ADMIN_NETWORK_LOCATION_RENDER_INGRESS_VERIFIED !== "true" ||
      process.env.BOT_REQUIRE_EDGE === "true" ||
      process.env.RENDER !== "true" ||
      process.env.RENDER_SERVICE_ID !== stagingServiceId ||
      process.env.TRAVEL_PROVIDER_MODE !== "staging" ||
      !stagingConfigurationUrl(process.env.NEXT_PUBLIC_APP_URL) ||
      !stagingConfigurationUrl(process.env.NEXTAUTH_URL) ||
      request.method !== "POST" || !eligibleLocationUrl(request.url)) return null;

  // An incomplete or rejected Worker claim must not fall through to proxy input.
  if (request.headers.has("cf-worker")) return null;
  for (const header of request.headers.keys()) if (header.startsWith("x-kurioticket-edge-")) return null;

  const trace = request.headers.get("rndr-id");
  if (!trace || !/^[a-zA-Z0-9_-]{1,128}$/.test(trace)) return null;
  const address = request.headers.get("cf-connecting-ip")?.trim() ?? "";
  return isIP(address) ? publicCloudflareVisitorIp(address) : null;
}
