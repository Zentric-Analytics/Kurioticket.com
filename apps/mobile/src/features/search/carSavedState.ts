import type { CarResult } from "../../api/travelApi";
import { useSavedActions, useSavedSelection } from "../../storage/useCanonicalSaved";
import { carSavedSignature } from "../../storage/savedMapping";

/** Account-backed canonical Car save state shared by iOS and Android. */
export function useSavedCar(result: CarResult, searchParams: Record<string, unknown>, journeyRequestId?: string | null) {
  const { toggleCar } = useSavedActions();
  const signature = carSavedSignature(result, searchParams);
  const saved = useSavedSelection(value => Boolean(signature && value.cars.has(signature)));
  return {
    saved,
    toggle: () => toggleCar(result, searchParams, journeyRequestId ?? (typeof searchParams.journeyRequestId === "string" ? searchParams.journeyRequestId : null)),
  };
}
