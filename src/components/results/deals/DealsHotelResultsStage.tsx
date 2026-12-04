"use client";

import { guidedPackageStage } from "@/lib/deals/guidedPackageSearchClient";
import { useCallback, useMemo } from "react";
import { HotelResultsExperience } from "@/components/results/HotelResultsClient";
import type { DealsSearch } from "@/lib/deals/dealsSearchParams";
import { buildDealsHotelResultsSearchInput } from "@/lib/deals/dealsHotelResults";
import { buildDealsHotelDetailsJourneyUrl } from "@/lib/deals/dealsJourneyRoutes";

export function DealsHotelResultsStage({ search }: { search: DealsSearch }) {
  const searchInput = useMemo(() => buildDealsHotelResultsSearchInput(search), [search]);
  const fetchSearch = useCallback((retry: boolean) => guidedPackageStage(search, "hotel", retry), [search]);
  return (
    <HotelResultsExperience
      guided
      searchInput={searchInput}
      fetchSearch={fetchSearch}
      buildDetailsHref={(hotelId) => buildDealsHotelDetailsJourneyUrl(search, hotelId)}
    />
  );
}
