import { timingSafeEqual } from "node:crypto";

import { getHotelPriceDetails } from "@/lib/hotels/hotelResultAvailability";
import { getPrisma } from "@/lib/prisma";
import type { FlightSearchParams, NormalizedFlightResult, NormalizedHotelResult } from "@/lib/types";
import { searchFlights } from "@/services/travel/flightAggregator";
import { searchHotels } from "@/services/travel/hotelAggregator";
import type { KayakRequestContext } from "@/services/travel/kayakMetasearchProvider";
import { searchCars } from "@/services/travel/carAggregator";
import type { CarSearchParams, NormalizedCarResult } from "@/lib/cars/types";
import { carPriceAlertOfferSchema, type CarPriceAlertOfferScope } from "@/lib/price-alerts/carPriceAlerts";
import { priceAlertEmail, sendOptionalEmail } from "@/services/emailService";
import { persistCanonicalNotificationEvent, type NotificationPersistenceClient } from "@/services/notificationService";
import { isFeatureEnabled } from "@/lib/feature-controls/service";
import { readCurrentHotelPriceAlertContext } from "@/lib/price-alerts/hotelPriceAlertContext";

export const PRICE_ALERT_BATCH_SIZE = 50;
const DEFAULT_RETRY_DELAY_MS = 1000 * 60 * 60;
const DEFAULT_CHECK_DELAY_MS = 1000 * 60 * 60 * 24;
export const CAR_AUTOMATIC_DROP_RATIO = 0.02;

export type ResolvedPrice = {
  provider: string;
  price: number;
  currency: string;
  payload?: Record<string, unknown>;
  url?: string;
};

type PriceAlertRecord = {
  id: string;
  userId: string;
  type: "FLIGHT" | "HOTEL" | "CAR";
  origin: string | null;
  destination: string;
  targetPrice: { toString(): string } | number | string | null;
  mode: "AUTOMATIC" | "TARGET";
  baselinePrice: { toString(): string } | number | string | null;
  lastNotifiedPrice: { toString(): string } | number | string | null;
  lastNotifiedAt: Date | null;
  currency: string;
  status: "ACTIVE" | "PAUSED" | "TRIGGERED" | "EXPIRED" | "DELETED";
  query: unknown;
  nextCheckAt: Date | null;
  user?: { email: string | null; name: string | null } | null;
};

type PriceAlertDb = {
  priceAlert: {
    findMany(args: unknown): Promise<PriceAlertRecord[]>;
    update(args: { where: { id: string }; data: Record<string, unknown> }): Promise<unknown>;
    updateMany(args: { where: Record<string, unknown>; data: Record<string, unknown> }): Promise<{ count: number }>;
  };
  priceSnapshot: {
    create(args: { data: Record<string, unknown> }): Promise<unknown>;
  };
  notification: NotificationPersistenceClient["notification"];
  $transaction<T>(fn: (tx: PriceAlertDb) => Promise<T>): Promise<T>;
};

export type PriceAlertProcessingCounts = {
  disabled?: boolean;
  processed: number;
  eventsCreated: number;
  sent: number;
  skippedByPreferences: number;
  notTriggered: number;
  failed: number;
};

export type PriceResolver = (alert: PriceAlertRecord) => Promise<ResolvedPrice>;
export type OptionalEmailSender = typeof sendOptionalEmail;

export function selectHotelPriceAlertResult(
  hotels: readonly NormalizedHotelResult[],
  requestedCurrency?: string,
  hotelId?: string,
): ResolvedPrice | null {
  const currency = requestedCurrency?.trim().toUpperCase();
  for (const hotel of hotels) {
    if (hotelId && hotel.id !== hotelId) continue;
    if (hotel.inventoryKind === "discovery") continue;

    const priceDetails = getHotelPriceDetails(hotel);
    if (priceDetails === null) continue;
    if (currency && priceDetails.currency.trim().toUpperCase() !== currency) continue;

    return {
      provider: hotel.provider,
      price: priceDetails.totalPrice,
      currency: priceDetails.currency,
      url: hotel.partnerRedirectUrl || hotel.bookingUrl || undefined,
      payload: {
        resultId: hotel.id,
      },
    };
  }

  return null;
}

export function selectCarPriceAlertResult(cars: readonly NormalizedCarResult[], requestedCurrency: string, scopedOffer?: CarPriceAlertOfferScope): ResolvedPrice | null {
  const currency = requestedCurrency.trim().toUpperCase();
  const candidates = cars.flatMap((car) => car.offers.map((offer) => ({ car, offer })))
    .filter(({ car, offer }) => Number.isFinite(offer.totalPrice) && offer.totalPrice > 0 && offer.currency.trim().toUpperCase() === currency &&
      (!scopedOffer || (car.id === scopedOffer.resultId && offer.id === scopedOffer.offerId &&
        (offer.bookingProviderName.trim() || offer.rentalCompanyName.trim()).toLowerCase() === scopedOffer.providerName.trim().toLowerCase())))
    .sort((left, right) => left.offer.totalPrice - right.offer.totalPrice || left.car.id.localeCompare(right.car.id) || left.offer.id.localeCompare(right.offer.id));
  const selected = candidates[0];
  return selected ? { provider: selected.offer.bookingProviderName, price: selected.offer.totalPrice, currency, url: selected.offer.bookingUrl, payload: { resultId: selected.car.id, offerId: selected.offer.id } } : null;
}

export function selectFlightPriceAlertResult(flights: readonly NormalizedFlightResult[], requestedCurrency: string): ResolvedPrice | null {
  const currency = requestedCurrency.trim().toUpperCase();
  const selected = flights
    .filter((flight) => flight.provider !== "KAYAK sandbox" && flight.currency.trim().toUpperCase() === currency && Number.isFinite(flight.price) && flight.price > 0)
    .sort((left, right) => left.price - right.price || left.id.localeCompare(right.id))[0];
  return selected ? { provider: selected.provider, price: selected.price, currency, url: selected.partnerRedirectUrl || selected.bookingUrl, payload: { resultId: selected.id } } : null;
}

export async function processDuePriceAlerts(options: {
  now?: Date;
  batchSize?: number;
  db?: PriceAlertDb;
  resolvePrice?: PriceResolver;
  sendEmail?: OptionalEmailSender;
  checkDelayMs?: number;
  retryDelayMs?: number;
  featureEnabled?: () => Promise<boolean>;
  kayak?: KayakRequestContext;
} = {}): Promise<PriceAlertProcessingCounts> {
  if (!(await (options.featureEnabled ?? (() => isFeatureEnabled("PRICE_ALERT_PROCESSING_ENABLED")))())) {
    console.info("[feature-controls:processor-disabled]", { processor: "price-alerts" });
    return { disabled: true, ...emptyCounts() };
  }
  const now = options.now ?? new Date();
  const db = options.db ?? (getPrisma() as unknown as PriceAlertDb);
  const resolvePrice = options.resolvePrice ?? ((alert: PriceAlertRecord) => resolveAlertPrice(alert, { kayak: options.kayak, now }));
  const sendEmail = options.sendEmail ?? sendOptionalEmail;
  const checkDelayMs = options.checkDelayMs ?? DEFAULT_CHECK_DELAY_MS;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const counts = emptyCounts();

  const alerts = await db.priceAlert.findMany({
    where: { status: "ACTIVE", nextCheckAt: { lte: now } },
    orderBy: { nextCheckAt: "asc" },
    take: options.batchSize ?? PRICE_ALERT_BATCH_SIZE,
    include: { user: { select: { email: true, name: true } } },
  });

  for (const alert of alerts) {
    if (alert.status !== "ACTIVE" || !alert.nextCheckAt || alert.nextCheckAt > now) continue;
    counts.processed += 1;
    try {
      const resolved = await resolvePrice(alert);
      const targetPrice = toFiniteNumber(alert.targetPrice);
      const baseline = toFiniteNumber(alert.lastNotifiedPrice) ?? toFiniteNumber(alert.baselinePrice);
      const isAutomatic = alert.mode === "AUTOMATIC";

      if (resolved.currency.toUpperCase() !== alert.currency.toUpperCase()) {
        await recordSuccessfulCheck(db, alert, resolved, now, new Date(now.getTime() + checkDelayMs));
        console.warn("[price-alerts:currency-mismatch]", { alertId: alert.id, expected: alert.currency, actual: resolved.currency });
        counts.notTriggered += 1;
        continue;
      }
      if (isAutomatic && baseline === null) {
        await recordSuccessfulCheck(db, alert, resolved, now, new Date(now.getTime() + checkDelayMs), { baselinePrice: resolved.price });
        counts.notTriggered += 1;
        continue;
      }
      const automaticDropRatio = baseline === null ? 0 : (baseline - resolved.price) / baseline;
      const automaticDrop = isAutomatic && baseline !== null && (alert.type === "CAR"
        ? automaticDropRatio >= CAR_AUTOMATIC_DROP_RATIO
        : baseline - resolved.price >= 25 || automaticDropRatio >= 0.15);

      if ((!isAutomatic && (targetPrice === null || resolved.price > targetPrice)) || (isAutomatic && !automaticDrop)) {
        await recordSuccessfulCheck(db, alert, resolved, now, new Date(now.getTime() + checkDelayMs));
        counts.notTriggered += 1;
        continue;
      }

      const hotelName = alert.type === "HOTEL" && alert.query && typeof alert.query === "object" && "hotelName" in alert.query && typeof alert.query.hotelName === "string" ? alert.query.hotelName.trim() : "";
      const route = hotelName ? `${hotelName} in ${alert.destination}` : alert.type !== "HOTEL" && alert.origin && alert.origin.toLowerCase() !== alert.destination.toLowerCase() ? `${alert.origin} to ${alert.destination}` : alert.destination;
      const dropPercent = Math.max(0, automaticDropRatio * 100);
      const automaticTitle = alert.type === "CAR" ? `Rental price dropped ${formatPercent(dropPercent)}` : `Price drop detected for ${route}`;
      const automaticBody = alert.type === "CAR" && baseline !== null
        ? `${formatPrice(baseline, resolved.currency)} → ${formatPrice(resolved.price, resolved.currency)} for your ${route} rental.`
        : `${formatPrice(resolved.price, resolved.currency)} is meaningfully lower than the tracked price.`;
      const eventKey = isAutomatic ? `price-alert:${alert.id}:automatic:${resolved.currency}:${resolved.price.toFixed(2)}` : buildPriceAlertIdempotencyKey(alert);
      const event = await db.$transaction(async (tx) => {
        const triggered = await tx.priceAlert.updateMany({ where: { id: alert.id, status: "ACTIVE", nextCheckAt: alert.nextCheckAt }, data: isAutomatic ? { lastSeenPrice: resolved.price, lastNotifiedPrice: resolved.price, lastNotifiedAt: now, lastCheckedAt: now, nextCheckAt: new Date(now.getTime() + checkDelayMs), consecutiveFailures: 0, lastErrorCode: null } : { status: "TRIGGERED", lastSeenPrice: resolved.price, lastCheckedAt: now, nextCheckAt: null } });
        if (triggered.count === 0) return null;
        await tx.priceSnapshot.create({ data: { priceAlertId: alert.id, provider: resolved.provider, price: resolved.price, currency: resolved.currency, payload: resolved.payload ?? {} } });
        return persistCanonicalNotificationEvent({ userId: alert.userId, eventKey, type: "PRICE_ALERT", title: isAutomatic ? automaticTitle : `Price target reached for ${route}`, body: isAutomatic ? automaticBody : `${formatPrice(resolved.price, resolved.currency)} is at or below your target.`, actionPath: "/price-alerts", metadata: { alertId: alert.id, mode: alert.mode, previousPrice: baseline, currentPrice: resolved.price, dropPercent, currency: resolved.currency } }, tx);
      });
      if (!event) continue;
      if (event.created) counts.eventsCreated += 1;
      if (!event.created) continue;

      if (!alert.user?.email) {
        console.warn("[price-alerts:missing-email]", { alertId: alert.id });
        continue;
      }

      const url = resolved.url || `${process.env.NEXT_PUBLIC_APP_URL || "https://kurioticket.com"}/dashboard/alerts`;
      const html = priceAlertEmail({ name: alert.user.name, route, price: formatPrice(resolved.price, resolved.currency), previousPrice: isAutomatic && baseline !== null ? formatPrice(baseline, resolved.currency) : undefined, url });
      const result = await sendEmail({
        userId: alert.userId,
        category: "priceAlerts",
        to: alert.user.email,
        subject: isAutomatic ? automaticTitle : `Price alert: ${route} reached ${formatPrice(resolved.price, resolved.currency)}`,
        html,
        template: "price_alert",
        idempotencyKey: eventKey,
        metadata: { alertId: alert.id, currentPrice: resolved.price, currency: resolved.currency },
      });

      if (result.skipped) {
        counts.skippedByPreferences += 1;
        continue;
      }

      counts.sent += 1;
    } catch (error) {
      counts.failed += 1;
      console.error("[price-alerts:process-failed]", safeError(error, alert.id));
      await scheduleRetry(db, alert.id, now, retryDelayMs);
    }
  }

  return counts;
}

export async function resolveAlertPrice(alert: PriceAlertRecord, options: {
  kayak?: KayakRequestContext;
  now?: Date;
  searchHotel?: typeof searchHotels;
} = {}): Promise<ResolvedPrice> {
  if (alert.type === "FLIGHT") {
    const search = alert.query as Partial<FlightSearchParams>;
    const result = await searchFlights(search as FlightSearchParams);
    if (result.results.length === 0) throw new Error("live_flight_price_unavailable");
    const selected = selectFlightPriceAlertResult(result.results, alert.currency);
    if (!selected) throw new Error("live_flight_price_unavailable");
    return selected;
  }
  if (alert.type === "CAR") {
    const query = alert.query as CarSearchParams & { offer?: unknown };
    const scopedOffer = query?.offer === undefined ? undefined : carPriceAlertOfferSchema.safeParse(query.offer);
    if (scopedOffer && !scopedOffer.success) throw new Error("invalid_car_offer_identity");
    const result = await searchCars(query);
    const selected = selectCarPriceAlertResult(result.results, alert.currency, scopedOffer?.data);
    if (!selected) throw new Error(scopedOffer ? "live_car_offer_unavailable" : "live_car_price_unavailable");
    return selected;
  }
  const hotel = readCurrentHotelPriceAlertContext(alert.query, alert.destination, options.now);
  if (!hotel) throw new Error("invalid_hotel_alert_criteria");
  const { hotelId } = hotel.property;
  const result = await (options.searchHotel ?? searchHotels)(hotel.search, {
    kayak: hotelId?.startsWith("kayak-sandbox:") ? options.kayak : undefined,
  });
  if (result.results.length === 0) throw new Error("live_hotel_price_unavailable");
  const selected = selectHotelPriceAlertResult(result.results, alert.currency, hotelId);
  if (selected === null) throw new Error("live_hotel_price_unavailable");
  return selected;
}

async function recordSuccessfulCheck(db: PriceAlertDb, alert: PriceAlertRecord, resolved: ResolvedPrice, now: Date, nextCheckAt: Date, extra: Record<string, unknown> = {}) {
  await db.$transaction(async (tx) => {
    const updated = await tx.priceAlert.updateMany({ where: { id: alert.id, status: "ACTIVE", nextCheckAt: alert.nextCheckAt }, data: { lastSeenPrice: resolved.price, lastProvider: resolved.provider, lastCheckedAt: now, nextCheckAt, consecutiveFailures: 0, lastErrorCode: null, ...extra } });
    if (updated.count > 0) await tx.priceSnapshot.create({ data: { priceAlertId: alert.id, provider: resolved.provider, price: resolved.price, currency: resolved.currency, payload: resolved.payload ?? {} } });
  });
}

async function scheduleRetry(db: PriceAlertDb, alertId: string, now: Date, retryDelayMs: number) {
  await db.priceAlert.updateMany({ where: { id: alertId, status: "ACTIVE" }, data: { nextCheckAt: new Date(now.getTime() + retryDelayMs) } });
}

function emptyCounts(): PriceAlertProcessingCounts { return { processed: 0, eventsCreated: 0, sent: 0, skippedByPreferences: 0, notTriggered: 0, failed: 0 }; }
function toFiniteNumber(value: PriceAlertRecord["targetPrice"] | undefined) { const n = value == null ? NaN : Number(value.toString()); return Number.isFinite(n) ? n : null; }
export function buildPriceAlertIdempotencyKey(alert: Pick<PriceAlertRecord, "id" | "targetPrice" | "currency">) { return `price-alert:${alert.id}:${alert.targetPrice?.toString() ?? "none"}:${alert.currency}`; }
function formatPrice(price: number, currency: string) { return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(price); }
function formatPercent(percent: number) { return `${new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(percent)}%`; }
function safeError(error: unknown, alertId: string) { return { alertId, message: error instanceof Error ? error.message : "Unknown price alert processing error" }; }

export function isAuthorizedCronRequest(request: Request, secret = process.env.PRICE_ALERTS_CRON_SECRET?.trim()) {
  if (!secret) return false;
  const authorization = request.headers.get("authorization")?.trim();
  if (!authorization?.startsWith("Bearer ")) return false;
  const value = authorization.slice("Bearer ".length).trim();
  const valueBuffer = Buffer.from(value);
  const expectedBuffer = Buffer.from(secret);
  return valueBuffer.length === expectedBuffer.length && timingSafeEqual(valueBuffer, expectedBuffer);
}
