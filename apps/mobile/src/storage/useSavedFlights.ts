import { useCallback } from "react";
import { resolveSavedAccount, useSavedAccount, useSavedAccountRefresh } from "./useSavedAccount";
import { useSavedSelection } from "./useCanonicalSaved";
import { TravelApiError } from "../api/travelApi";
import { favoriteAction } from "./favoriteAccess";
import { showFavoriteSignInPrompt } from "./favoriteSignInPrompt";
import { getSessionRevision } from "./sessionEvents";
import { clearSession, readSession } from "./sessionStorage";
import { flightSavedSignature, type SavableFlight } from "./savedMapping";
import { captureNativeSavedInteraction, recordNativeSavedInteraction } from "../features/privacy/nativeSavedTracking";

export function useSavedFlights() {
  useSavedAccountRefresh();
  const account = useSavedAccount();
  const savedFlights = useSavedSelection(value => value.flights);
  const pendingFlightKeys = useSavedSelection(value => value.pendingFlightKeys);
  const refresh = useCallback(() => resolveSavedAccount().then(repository => repository?.refresh()), []);
  const toggle = useCallback(async (flight: SavableFlight, searchParams?: Record<string, unknown>, journeyRequestId?: string | null) => {
    const intent = captureNativeSavedInteraction(journeyRequestId);
    const revision = getSessionRevision();
    const repository = account === undefined ? await resolveSavedAccount() : account;
    if (revision !== getSessionRevision()) return;
    const resolvedUserId = repository?.ownerId ?? null;
    if (favoriteAction(resolvedUserId) === "sign-in" || !repository) {
      showFavoriteSignInPrompt("/saved");
      return;
    }
    const session = await readSession().catch(() => null);
    if (!session || session.user.id !== resolvedUserId || revision !== getSessionRevision()) return;
    const key = flightSavedSignature(flight);
    if (repository.readSnapshot().pendingFlightKeys.has(key)) return;
    const operation = repository.readSnapshot().flights.has(key) ? "remove" : "save";
    try {
      const acknowledgment = await repository.toggleFlight(flight, searchParams, intent);
      if (!acknowledgment) return;
      void recordNativeSavedInteraction({
        ...acknowledgment,
        product: "FLIGHT", resultId: flight.id,
        observedResult: { label: flight.airlineName, provider: flight.provider,
          amount: flight.price, currency: flight.currency, priceBasis: "total" },
      }, intent);
    } catch (error) {
      if (error instanceof TravelApiError && error.status === 401) {
        await clearSession(session.token);
        showFavoriteSignInPrompt("/saved");
        return;
      }
      if (__DEV__ && error instanceof TravelApiError && error.status === 400) {
        const serverError = error.details?.error;
        console.warn("Saved flight mutation rejected", {
          operation,
          status: error.status,
          code: error.code,
          serverCode: typeof serverError === "object" && serverError !== null ? (serverError as Record<string, unknown>).code : undefined,
          serverMessage: error.message,
        });
      }
      throw error;
    }
  }, [account]);
  return { savedFlights, pendingFlightKeys, toggle, refresh };
}
