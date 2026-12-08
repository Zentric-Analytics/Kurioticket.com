"use client";

import { useEffect, useRef, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import type { CarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import { deleteBackendCar, fetchBackendSavedCars, saveBackendCar, type SavedCarApiItem } from "@/lib/saved-items-api";
import { SAVED_CARS_INVALIDATED_EVENT } from "@/lib/saved-car-events";
import { useSavedResultActivity } from "@/components/results/useSavedResultActivity";

const SAVED_CARS_CHANGED_EVENT = "kurioticket:saved-cars-changed";
let savedCarsOwner = "";
let savedCarsCache: SavedCarApiItem[] | null = null;
let savedCarsRequest: Promise<SavedCarApiItem[]> | null = null;
let savedCarsRevision = 0;

function clearSavedCarsCache(owner = "") {
  savedCarsRevision += 1;
  savedCarsOwner = owner;
  savedCarsCache = null;
  savedCarsRequest = null;
}

function loadSavedCars(owner: string) {
  if (savedCarsOwner !== owner) clearSavedCarsCache(owner);
  if (savedCarsCache) return Promise.resolve(savedCarsCache);
  if (savedCarsRequest) return savedCarsRequest;
  const requestRevision = savedCarsRevision;
  const request: Promise<SavedCarApiItem[]> = fetchBackendSavedCars()
    .then((response) => {
      if (response.ok && savedCarsRevision === requestRevision) savedCarsCache = response.items ?? [];
      return savedCarsCache ?? [];
    })
    .finally(() => { if (savedCarsRequest === request) savedCarsRequest = null; });
  savedCarsRequest = request;
  return request;
}

function publishSavedCars(items: SavedCarApiItem[]) {
  savedCarsRevision += 1;
  savedCarsCache = items;
  window.dispatchEvent(new Event(SAVED_CARS_CHANGED_EVENT));
}

const resultId = (item: SavedCarApiItem) => {
  if (typeof item.resultId === "string") return item.resultId;
  if (item.payload && typeof item.payload === "object" && "result" in item.payload) {
    const result = item.payload.result;
    if (result && typeof result === "object" && "id" in result && typeof result.id === "string") return result.id;
  }
  return null;
};

const carIdentity = (id: string, provider: string, modelName: string, search: CarSearchParams) => JSON.stringify([
  id, provider.trim().toLowerCase(), modelName.trim().toLowerCase(), search.pickupLocation.trim().toLowerCase(),
  search.dropoffLocation.trim().toLowerCase(), search.pickupDate, search.pickupTime, search.dropoffDate,
  search.dropoffTime, search.driverAge,
]);

function savedCarIdentity(item: SavedCarApiItem) {
  if (!item.payload || typeof item.payload !== "object" || !("searchParams" in item.payload)) return null;
  const search = item.payload.searchParams;
  if (!search || typeof search !== "object") return null;
  const params = search as CarSearchParams;
  const id = resultId(item);
  return id ? carIdentity(id, item.provider, item.modelName, params) : null;
}

export function useSavedCar(car: NormalizedCarResult, search: CarSearchParams, requestId?: string | null) {
  const { data: session, status } = useSession();
  const accountSessionId = status === "authenticated" ? session?.user?.accountSessionId : undefined;
  const owner = session?.user?.email ?? "authenticated-user";
  const offer = car.offers[0];
  const identity = offer ? carIdentity(car.id, offer.bookingProviderName || offer.rentalCompanyName || car.rentalCompanyName, car.modelName, search) : null;
  const beginSavedResult = useSavedResultActivity(identity ?? car.id, requestId, accountSessionId);
  const [savedItem, setSavedItem] = useState<SavedCarApiItem | null>(null);
  const saving = useRef(false);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    if (status !== "authenticated") { clearSavedCarsCache(); queueMicrotask(() => setSavedItem(null)); return; }
    const update = () => setSavedItem(savedCarsCache?.find((item) => savedCarIdentity(item) === identity) ?? null);
    const invalidate = () => { clearSavedCarsCache(owner); void loadSavedCars(owner).then(update).catch(() => undefined); };
    void loadSavedCars(owner).then(update).catch(() => undefined);
    window.addEventListener(SAVED_CARS_CHANGED_EVENT, update);
    window.addEventListener(SAVED_CARS_INVALIDATED_EVENT, invalidate);
    return () => { window.removeEventListener(SAVED_CARS_CHANGED_EVENT, update); window.removeEventListener(SAVED_CARS_INVALIDATED_EVENT, invalidate); };
  }, [identity, owner, status]);

  const observedResult = offer && Number.isFinite(offer.totalPrice) && offer.totalPrice > 0
    && /^[A-Z]{3}$/.test(offer.currency) ? {
      label: car.modelName, provider: offer.bookingProviderName || offer.rentalCompanyName || car.rentalCompanyName,
      amount: offer.totalPrice, currency: offer.currency, priceBasis: "total" as const,
    } : undefined;

  async function toggleSavedCar() {
    if (saving.current || status === "loading") return;
    if (status !== "authenticated") { await signIn(undefined, { callbackUrl: window.location.href }); return; }
    const previous = savedItem;
    saving.current = true;
    const activity = beginSavedResult().prepare();
    setPending(true);
    if (previous) setSavedItem(null);
    try {
      if (previous) {
        const response = await deleteBackendCar(previous.id, accountSessionId, activity);
        if (response.ok) {
          publishSavedCars((savedCarsCache ?? []).filter((item) => item.id !== previous.id));
          activity.record({ action: "saved_item_removed", product: "CAR", resultId: car.id,
            mutationReceipt: response.mutationReceipt, observedResult });
        }
        else setSavedItem(previous);
        return;
      }
      if (!offer) return;
      const response = await saveBackendCar({
        resultId: car.id,
        provider: offer.bookingProviderName || offer.rentalCompanyName || car.rentalCompanyName,
        modelName: car.modelName,
        categoryLabel: car.categoryLabel,
        pickupLocation: search.pickupLocation,
        dropoffLocation: search.dropoffLocation,
        pickupDate: search.pickupDate,
        pickupTime: search.pickupTime,
        dropoffDate: search.dropoffDate,
        dropoffTime: search.dropoffTime,
        driverAge: search.driverAge,
        totalPrice: offer.totalPrice,
        currency: offer.currency,
        payload: { result: car, searchParams: search },
      }, accountSessionId, activity);
      if (response.ok && response.item) {
        const item = { ...response.item, type: "car" as const, resultId: car.id };
        publishSavedCars([...(savedCarsCache ?? []), item]);
        activity.record({ action: "saved_item_confirmed", product: "CAR", resultId: car.id,
          mutationReceipt: response.mutationReceipt, observedResult });
      }
      else if (response.duplicate) {
        clearSavedCarsCache(owner);
        const refreshed = await fetchBackendSavedCars();
        if (refreshed.ok) publishSavedCars(refreshed.items ?? []);
      }
    } finally { saving.current = false; setPending(false); }
  }

  return { isSaved: status === "authenticated" && Boolean(savedItem), pending: pending || status === "loading", toggleSavedCar };
}
