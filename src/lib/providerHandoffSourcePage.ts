import { pageViewInfo, pageViewKey } from "./pageViewCatalog";
import { journeySourcePath } from "./search-journey";

const sourceAliases: Record<"flight" | "hotel" | "car", readonly string[]> = {
  flight: ["/flight_details", "/native_flight_details", "/redirect_confirmation", "/redirect"],
  hotel: ["/hotel_details", "/native_hotel_details", "/redirect_confirmation", "/redirect"],
  car: [],
};

/** Report approved handoff source labels without dynamic identifiers. */
export function providerHandoffSourcePage(product: unknown, value: unknown): string | undefined {
  if (typeof value !== "string" || typeof product !== "string") return undefined;
  const type = product.toLowerCase();
  if (type !== "flight" && type !== "hotel" && type !== "car") return undefined;
  const path = journeySourcePath(value);
  if (!path) return undefined;
  if (sourceAliases[type].includes(path)) return path;
  const webPage = pageViewKey(path, "web");
  if (webPage === `${type}_results` || webPage === `${type}_details`) {
    return pageViewInfo(webPage)?.webPath ?? undefined;
  }
  const nativePage = pageViewKey(path, "native");
  if (nativePage === `${type}_results` || nativePage === `${type}_details`) {
    return pageViewInfo(nativePage)?.nativePath ?? undefined;
  }
  return undefined;
}
