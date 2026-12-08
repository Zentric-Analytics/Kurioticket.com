import { hotelPriceAlertCriteriaKey, readHotelPriceAlertCriteria } from "../../../../../src/shared/hotelPriceAlertCriteria";
import type { HotelResult, MobilePriceAlert } from "../../api/travelApi";
import { supportedCurrencies } from "../../config/supportedCurrencies";
import type { SearchPlan } from "./travelSearchModel";

const supported = new Set(supportedCurrencies.map(({ code }) => code));
const text = (value: unknown) => String(value ?? "").trim().toLowerCase();

export type HotelAlertProperty = { id: string; name: string };

export function hotelAlertPresentation(product: "flight" | "hotel" | "car", plan: SearchPlan | undefined, results: HotelResult[]) {
  const comparable = product === "hotel" && plan ? results.filter((result) => Number.isFinite(result.totalPrice) && (result.totalPrice ?? 0) > 0 && supported.has(String(result.currency).toUpperCase())) : [];
  const currencies = [...new Set(comparable.map((result) => String(result.currency).toUpperCase()))];
  return { visible: product === "hotel" && Boolean(plan), comparable, currencies, enabled: currencies.length > 0 };
}

export function buildHotelPriceAlertPayload(plan: SearchPlan, targetPrice: number, currency: string, hotel?: HotelAlertProperty) {
  const query = readHotelPriceAlertCriteria(plan.payload);
  if (!query) throw new Error("Invalid hotel stay for price alert.");
  const normalizedCurrency = currency.trim().toUpperCase();
  if (!supported.has(normalizedCurrency)) throw new Error("Unsupported alert currency.");
  return {
    type: "HOTEL" as const,
    destination: query.destination,
    targetPrice,
    mode: "TARGET" as const,
    currency: normalizedCurrency,
    query: {
      ...query,
      ...(hotel ? { hotelId: hotel.id.trim(), hotelName: hotel.name.trim() } : {}),
    },
  };
}

export function hotelPriceAlertMatchesPlan(alert: MobilePriceAlert, plan: SearchPlan, hotelId?: string) {
  if (alert.type !== "HOTEL") return false;
  if (text(alert.query.hotelId) !== text(hotelId)) return false;
  const expected = hotelPriceAlertCriteriaKey(plan.payload);
  return expected !== null && hotelPriceAlertCriteriaKey(alert.query) === expected;
}

export function matchingHotelPriceAlert(alerts: MobilePriceAlert[], plan: SearchPlan, hotelId?: string) {
  const matches = alerts.filter((alert) => hotelPriceAlertMatchesPlan(alert, plan, hotelId));
  return matches.find(({ status }) => status === "ACTIVE") ?? matches.find(({ status }) => status === "PAUSED");
}
