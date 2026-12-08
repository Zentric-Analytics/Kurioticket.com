"use client";

import { useEffect, useRef, useState } from "react";
import { signIn, useSession } from "next-auth/react";
import type { SavedHotelSnapshot } from "@/components/results/hotelSavedStorage";
import { useSavedResultActivity } from "@/components/results/useSavedResultActivity";
import {
  deleteBackendHotel,
  fetchBackendSavedHotels,
  saveBackendHotel,
  type SavedHotelApiItem,
} from "@/lib/saved-items-api";

type UseSavedHotelOptions = {
  hotelId: string;
  getSnapshot: () => SavedHotelSnapshot;
  searchRequestId?: string | null | (() => string | null | undefined);
  captureSearchReference?: () => () => string | null;
  selectionKey?: string;
};

function getSavedHotelResultId(item: SavedHotelApiItem): string | null {
  if (
    item.payload &&
    typeof item.payload === "object" &&
    "hotelResultId" in item.payload &&
    typeof item.payload.hotelResultId === "string"
  ) {
    return item.payload.hotelResultId;
  }

  return null;
}

export function useSavedHotel({ hotelId, getSnapshot, searchRequestId, captureSearchReference, selectionKey = hotelId }: UseSavedHotelOptions) {
  const { data: session, status: sessionStatus } = useSession();
  const accountSessionId = sessionStatus === "authenticated" ? session?.user?.accountSessionId : undefined;
  const beginSavedResult = useSavedResultActivity(selectionKey, searchRequestId, accountSessionId, captureSearchReference);
  const saving = useRef(false);
  const [isSaved, setIsSaved] = useState(false);

  const observedResult = () => {
    try {
      const snapshot = getSnapshot();
      return Number.isFinite(snapshot.totalPrice) && snapshot.totalPrice > 0
        && /^[A-Z]{3}$/.test(snapshot.currency)
        ? { label: snapshot.hotelName, provider: snapshot.provider,
            amount: snapshot.totalPrice, currency: snapshot.currency, priceBasis: "total" as const }
        : undefined;
    } catch {
      return undefined;
    }
  };

  useEffect(() => {
    let active = true;
    if (sessionStatus !== "authenticated") {
      queueMicrotask(() => { if (active) setIsSaved(false); });
      return () => { active = false; };
    }
    void fetchBackendSavedHotels()
      .then((result) => {
        if (active && result.ok && result.items) {
          setIsSaved(result.items.some((item) => getSavedHotelResultId(item) === hotelId));
        }
      })
      .catch(() => undefined);
    return () => { active = false; };
  }, [hotelId, sessionStatus]);

  async function toggleSavedHotel() {
    if (saving.current || sessionStatus === "loading") return;
    if (sessionStatus === "unauthenticated") {
      await signIn(undefined, { callbackUrl: window.location.href });
      return;
    }
    if (sessionStatus === "authenticated") {
      saving.current = true;
      const intent = beginSavedResult();
      try {
        const result = await fetchBackendSavedHotels();
        const savedHotel = result.items?.find((item) => getSavedHotelResultId(item) === hotelId);

        if (savedHotel) {
          const activity = intent.prepare();
          const deleteResult = await deleteBackendHotel(savedHotel.id, accountSessionId, activity);
          if (deleteResult.ok) {
            setIsSaved(false);
            activity.record({ action: "saved_item_removed", product: "HOTEL", resultId: hotelId,
              mutationReceipt: deleteResult.mutationReceipt, observedResult: observedResult() });
          }
          return;
        }

        const snapshot = getSnapshot();
        const activity = intent.prepare();
        const saveResult = await saveBackendHotel({
          provider: snapshot.provider,
          hotelName: snapshot.hotelName,
          destination: snapshot.destination,
          checkIn: snapshot.checkIn,
          checkOut: snapshot.checkOut,
          totalPrice: snapshot.totalPrice,
          currency: snapshot.currency,
          payload: { ...snapshot, hotelResultId: hotelId },
        }, accountSessionId, activity);
        if (saveResult.ok || saveResult.duplicate) setIsSaved(true);
        if (saveResult.ok && !saveResult.duplicate) activity.record({
          action: "saved_item_confirmed", product: "HOTEL", resultId: hotelId,
          mutationReceipt: saveResult.mutationReceipt, observedResult: observedResult(),
        });
      } finally {
        saving.current = false;
      }
    }

  }

  return {
    isSaved: sessionStatus === "authenticated" && isSaved,
    toggleSavedHotel,
  };
}
