import { useCallback, useReducer, type SetStateAction } from "react";
import { emptyHotelFilters, type HotelFilters } from "./hotelFilters";

const resolve = (action: SetStateAction<HotelFilters>, current: HotelFilters) => typeof action === "function" ? action(current) : action;

/** Keeps committed selections across result batches while rejecting queued stale drafts. */
export function useHotelFilterState(generation: object) {
  type Action = { next: SetStateAction<HotelFilters>; expectedGeneration?: object };
  // React invokes the current render's reducer when rebasing a transition. A
  // useState updater can be evaluated eagerly against an older generation.
  const [filters, dispatch] = useReducer((current: HotelFilters, action: Action) =>
    action.expectedGeneration && action.expectedGeneration !== generation ? current : resolve(action.next, current), undefined, emptyHotelFilters);
  const setFilters = useCallback((action: SetStateAction<HotelFilters>) => {
    dispatch({ next: action });
  }, []);
  const setOwnedFilters = useCallback((action: SetStateAction<HotelFilters>) => {
    dispatch({ next: action, expectedGeneration: generation });
  }, [generation]);
  return { filters, setFilters, setOwnedFilters };
}
