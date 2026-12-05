import { getPrimaryCarOffer } from "@/lib/cars/carResults";
import type { NormalizedCarResult } from "@/lib/cars/types";
import { getHotelPriceDetails } from "@/lib/hotels/hotelResultAvailability";
import { productionSandboxHost } from "@/lib/productionSandboxPolicy";
import { isStagingEnvironment } from "@/lib/stagingSafety";
import type { PublicFlightResult, PublicHotelResult } from "@/lib/types";
import { sandboxBookingUrl } from "@/services/travel/kayakSandboxPublic";
import { isProviderHotelResult } from "@/services/travel/hotelInventorySource";
import { hasDisplayOnlyInventory } from "@/shared/presentation/sandboxInventory";
import { nativePackagePlatform } from "./packageContinuity";
import type { NativePackageStagingHandoff } from "@/lib/resultHandoffAuthorizationWire";

export function allowsNativePackageStagingHandoff(request: Request) {
  return Boolean(nativePackagePlatform(request) && isStagingEnvironment() && !productionSandboxHost());
}

function isSandboxSelection(result: { id: string; provider?: string }, providerMatches = result.provider === "KAYAK sandbox") {
  return providerMatches && result.id.startsWith("kayak-sandbox:") && !hasDisplayOnlyInventory(result);
}

export function nativePackageStagingFlight(result: PublicFlightResult & { providerHandoffAvailable: boolean }): NativePackageStagingHandoff[] {
  return isSandboxSelection(result) && result.providerHandoffAvailable && sandboxBookingUrl(result.partnerRedirectUrl || result.bookingUrl)
    ? [{ resultId: result.id }] : [];
}

export function nativePackageStagingHotel(result: PublicHotelResult): NativePackageStagingHandoff[] {
  return isSandboxSelection(result) && isProviderHotelResult(result) && getHotelPriceDetails(result) &&
    result.inventoryKind !== "discovery" && sandboxBookingUrl(result.partnerRedirectUrl || result.bookingUrl)
    ? [{ resultId: result.id }] : [];
}

export function nativePackageStagingCar(result: NormalizedCarResult): NativePackageStagingHandoff[] {
  const offer = isSandboxSelection(result, result.inventorySource === "kayak-sandbox") ? getPrimaryCarOffer(result) : undefined;
  return offer && sandboxBookingUrl(offer.bookingUrl) ? [{ resultId: result.id, rateId: offer.id }] : [];
}
