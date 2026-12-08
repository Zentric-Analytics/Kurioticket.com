import { cookies } from "next/headers";

import { AppHeader } from "@/components/layout/AppHeader";
import { Footer } from "@/components/layout/Footer";
import {
  HotelDetailsClient,
  type HotelDetailsSearchContext,
} from "@/components/results/HotelDetailsClient";
import { getTranslations } from "@/lib/i18n";
import { translations as enTranslations } from "@/lib/i18n/en";
import { LOCALE_COOKIE_KEY } from "@/lib/preferences/preferences";
import { decodeHotelRouteId } from "@/lib/hotels/hotelRouteId";
import { readHotelPetFriendlyParam, readHotelRoomCompositionParam } from "@/lib/hotels/hotelSearchRouteCriteria";

type HotelDetailsPageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function getFirstSearchParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export async function generateMetadata() {
  const cookieStore = await cookies();
  const t = getTranslations(cookieStore.get(LOCALE_COOKIE_KEY)?.value);

  return {
    title: t["metadata.hotelDetails.title"] || enTranslations["metadata.hotelDetails.title"],
    description:
      t["metadata.hotelDetails.description"] ||
      enTranslations["metadata.hotelDetails.description"],
  };
}

export default async function HotelDetailsPage({
  params,
  searchParams,
}: HotelDetailsPageProps) {
  const [{ id: routeId }, query] = await Promise.all([params, searchParams]);
  const id = decodeHotelRouteId(routeId);
  const searchContext = {
    destinationId: getFirstSearchParam(query.destinationId),
    destination: getFirstSearchParam(query.destination),
    checkIn: getFirstSearchParam(query.checkIn),
    checkOut: getFirstSearchParam(query.checkOut),
    guests: getFirstSearchParam(query.guests),
    adults: getFirstSearchParam(query.adults),
    children: getFirstSearchParam(query.children),
    destinationLocation: getFirstSearchParam(query.destinationLocation),
    rooms: getFirstSearchParam(query.rooms),
    petFriendly: readHotelPetFriendlyParam(getFirstSearchParam(query.petFriendly)),
    roomComposition: readHotelRoomCompositionParam(getFirstSearchParam(query.roomComposition)),
    provider:
      getFirstSearchParam(query.provider) === "kayak-sandbox"
        ? "kayak-sandbox"
        : undefined,
  } satisfies HotelDetailsSearchContext;

  return (
    <>
      <div className="hidden lg:block" data-hotel-details-desktop-header>
        <AppHeader
          flushDesktopBottom
          hotelDesktopBoundary
          flushMobileBottom
          hideDesktopTravelNav
          hideMobileCategoryTabs
        />
      </div>
      <div
        className="pt-[env(safe-area-inset-top)] lg:pt-0"
        data-hotel-details-mobile-safe-area
      >
        <HotelDetailsClient
          id={id}
          searchContext={searchContext}
        />
      </div>
      <div className="hidden lg:block" data-hotel-details-desktop-footer>
        <Footer variant="brand-legal-only" />
      </div>
    </>
  );
}
