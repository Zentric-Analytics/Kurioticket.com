import { useLayoutEffect, useState } from "react";
import type { HotelFilterOptions } from "./hotelFilters";
import type { HotelOptionsReadiness } from "./useHotelFilterOptions";

/** Retain usable facets only inside the same search/destination/FX scope.
 * Counts are explicitly marked as updating until the new atomic facets arrive. */
export function useHotelFacetSnapshot(enabled: boolean, scope: object, state: HotelOptionsReadiness) {
  const [previous, setPrevious] = useState<{ scope: object; options: HotelFilterOptions } | null>(null);
  useLayoutEffect(() => {
    setPrevious(current => {
      if (!enabled) return null;
      if (state.status === "ready") return current?.scope === scope && current.options === state.options ? current : { scope, options: state.options };
      return current?.scope === scope ? current : null;
    });
  }, [enabled, scope, state.status, state.options]);
  const options = state.options ?? (enabled && previous?.scope === scope ? previous.options : null);
  return { options, updating: enabled && state.status === "pending" && options !== null };
}
