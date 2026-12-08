import { CryptoDigestAlgorithm, digest, digestStringAsync } from "expo-crypto";
import { useEffect, useRef } from "react";
import { Platform } from "react-native";
import { priceAlertMutationResultReference, priceAlertMutationSearchReference } from "../../../../../src/shared/priceAlertMutationProtocol";
import type { NativePriceAlertSearchIntent } from "../../api/travelApi";
import { journeyEvents } from "./journeyEvents";
import { visitorIdentity } from "./visitorIdentity";

type PreparedResult = { raw: string; intent: NativePriceAlertSearchIntent };

/** Each action rechecks its original search and consent before using prepared evidence. */
export function useNativePriceAlertSearch(requestId: string | null | undefined, resultId?: string) {
  const prepared = useRef<PreparedResult | undefined>(undefined);
  useEffect(() => {
    const intent = captureNativePriceAlertSearch(requestId, resultId);
    prepared.current = intent && resultId !== undefined ? { raw: resultId, intent } : undefined;
    return () => { prepared.current = undefined; };
  }, [requestId, resultId]);
  return () => captureNativePriceAlertSearch(requestId, resultId, prepared.current);
}

export function captureNativePriceAlertSearch(requestId: string | null | undefined, resultId?: string, prepared?: PreparedResult): NativePriceAlertSearchIntent | undefined {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  const reference = priceAlertMutationSearchReference(requestId);
  const context = visitorIdentity.trackingContext();
  if (!reference || context === null || !journeyEvents.hasSearch(requestId ?? undefined)) return;
  if (resultId === undefined) return { context, requestId: reference };
  if (!resultId || resultId.length > 4096) return;
  if (prepared?.raw === resultId && prepared.intent.context === context && prepared.intent.requestId === reference) return prepared.intent;
  const publicResultId = priceAlertMutationResultReference(resultId);
  if (publicResultId) return { context, requestId: reference, readResultId: () => publicResultId };

  // Expo's native byte digest computes before returning its Promise on iOS
  // and Android. Its result is ready even with only the existing session reads.
  let normalized: string | undefined;
  try {
    const pending = typeof TextEncoder === "undefined"
      ? digestStringAsync(CryptoDigestAlgorithm.SHA256, resultId)
      : digest(CryptoDigestAlgorithm.SHA256, new TextEncoder().encode(resultId))
        .then(bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, "0")).join(""));
    void pending
      .then(value => { if (/^[a-f0-9]{64}$/.test(value)) normalized = value; })
      .catch(() => undefined);
  } catch { /* Optional evidence must not delay the mutation. */ }
  return { context, requestId: reference, readResultId: () => normalized };
}
