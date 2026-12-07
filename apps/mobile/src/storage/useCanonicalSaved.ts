import { useSyncExternalStore } from "react";
import type { SavedSnapshot } from "./savedRepository";
import { useSavedAccount, useSavedAccountRefresh } from "./useSavedAccount";
import { favoriteAction } from "./favoriteAccess";
import { showFavoriteSignInPrompt } from "./favoriteSignInPrompt";
import { carSavedSignature, mapHotelToSaved } from "./savedMapping";
import { recordNativeSavedInteraction } from "../features/privacy/nativeSavedTracking";
import { visitorIdentity } from "../features/privacy/visitorIdentity";

const emptySnapshot: SavedSnapshot = { destinationIds: new Set(), flights: new Map(), cars: new Map(), pendingFlightKeys: new Set(), items: [], loading: true, error: "" };
const subscribeEmpty = () => () => undefined;
const selectSnapshot = (snapshot: Readonly<SavedSnapshot>) => snapshot;

export function useSavedSelection<T>(select: (snapshot: Readonly<SavedSnapshot>) => T): T {
  const repository = useSavedAccount();
  return useSyncExternalStore(
    repository?.subscribeChanges ?? subscribeEmpty,
    () => select(repository?.readSnapshot() ?? emptySnapshot),
    () => select(emptySnapshot),
  );
}

export function useCanonicalSaved() {
  useSavedAccountRefresh();
  const value = useSavedSelection(selectSnapshot);
  return { ...value, ...useSavedActions() };
}

export function isSavedHotel(snapshot: Readonly<SavedSnapshot>, id: string) {
  return snapshot.items.some(item => item.type === "hotel"
    && ((item.payload as Record<string, unknown> | undefined)?.result as { id?: string } | undefined)?.id === id);
}

export function useSavedActions() {
  const repository = useSavedAccount();
  return {
    toggleHotel: async (hotel: import("../api/travelApi").HotelResult, params: Record<string, unknown>, journeyRequestId?: string | null) => {
      const context = visitorIdentity.trackingContext();
      if (favoriteAction(repository?.ownerId ?? null) === "sign-in" || !repository) {
        showFavoriteSignInPrompt("/saved");
        return;
      }
      if (!mapHotelToSaved(hotel, params)) return;
      const wasSaved = isSavedHotel(repository.readSnapshot(), hotel.id);
      if (!(await repository.toggleHotel(hotel, params))) return;
      void recordNativeSavedInteraction({ action: wasSaved ? "saved_item_removed" : "saved_item_confirmed",
        product: "HOTEL", resultId: hotel.id, requestId: journeyRequestId,
        observedResult: typeof hotel.currency === "string" ? { label: hotel.name, provider: hotel.provider,
          amount: Number(hotel.totalPrice), currency: hotel.currency, priceBasis: "total" } : undefined }, context);
    },
    toggleCar: async (car: import("../api/travelApi").CarResult, params: Record<string, unknown>, journeyRequestId?: string | null) => {
      const context = visitorIdentity.trackingContext();
      if (favoriteAction(repository?.ownerId ?? null) === "sign-in" || !repository) {
        showFavoriteSignInPrompt("/saved");
        return;
      }
      const signature = carSavedSignature(car, params);
      if (!signature) return;
      const wasSaved = repository.readSnapshot().cars.has(signature);
      if (!(await repository.toggleCar(car, params))) return;
      void recordNativeSavedInteraction({ action: wasSaved ? "saved_item_removed" : "saved_item_confirmed",
        product: "CAR", resultId: car.id, requestId: journeyRequestId,
        observedResult: car.offers[0] ? { label: car.modelName,
          provider: car.offers[0].bookingProviderName || car.offers[0].rentalCompanyName || car.rentalCompanyName || "",
          amount: car.offers[0].totalPrice, currency: car.offers[0].currency, priceBasis: "total" } : undefined }, context);
    },
    remove: async (type: "flight" | "hotel" | "car" | "search", id: string) => { await repository?.remove(type, id); },
    refresh: async () => { await repository?.refresh(); },
  };
}
