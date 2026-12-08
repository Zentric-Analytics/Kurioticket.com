import { createHash } from "node:crypto";
import { z } from "zod";
import { hotelOccupancy } from "@/lib/hotels/hotelOccupancy";
import { canonicalCarPriceAlertQuerySchema } from "@/lib/price-alerts/carPriceAlerts";
import { canonicalFlightPriceAlertQuerySchema } from "@/lib/price-alerts/flightPriceAlerts";

type Search = {
  type: string;
  origin: string | null;
  destination: string | null;
  checkIn: Date | null;
  checkOut: Date | null;
  query: unknown;
};
type Alert = Pick<Search, "type" | "origin" | "query"> & { destination: string };
type Monetary = { toString(): string } | string | number | null;

const typeSchema = z.enum(["FLIGHT", "HOTEL", "CAR"]);
const moneySchema = z.string().regex(/^(?:0|[1-9]\d{0,9})(?:\.\d{1,2})?$/);
const identifier = z.string().min(1).max(600).regex(/^[^\s\p{Cc}]+$/u).refine(value => !value.includes("://"));
const resultEvidenceSchema = z.object({
  resultId: identifier,
  offerId: identifier.optional(),
  providerName: z.string().trim().min(1).max(240).regex(/^[^\p{Cc}<>]+$/u).optional(),
}).strict();
const snapshotSchema = z.object({
  version: z.literal(1),
  type: typeSchema,
  criteriaDigest: z.string().regex(/^[a-f0-9]{64}$/),
  resultEvidence: resultEvidenceSchema.optional(),
  mode: z.enum(["AUTOMATIC", "TARGET"]),
  currency: z.string().regex(/^[A-Z]{3}$/),
  targetPrice: moneySchema.nullable(),
  baselinePrice: moneySchema.nullable(),
}).strict();

export type PriceAlertVerificationSnapshot = z.infer<typeof snapshotSchema>;
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hotelQuery = z.object({
  destination: z.string().trim().min(2).max(120), checkIn: isoDate, checkOut: isoDate,
  guests: z.number().int().min(1).max(12), rooms: z.number().int().min(1).max(6),
  adults: z.number().int().min(1).max(12).optional(), children: z.number().int().min(0).max(11).optional(),
  petFriendly: z.boolean().optional(),
  roomComposition: z.array(z.object({ adults: z.number().int().min(1).max(12), children: z.number().int().min(0).max(11) })).max(6).optional(),
}).refine(details => details.checkOut > details.checkIn);

const comparable = (value: string | null | undefined) => value?.trim().toLowerCase() ?? "";
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};

function matchFlightLegs(value: unknown, query: z.infer<typeof canonicalFlightPriceAlertQuerySchema>) {
  if (value === undefined) return true;
  const expected = [[query.origin, query.destination, query.departureDate]];
  if (query.returnDate) expected.push([query.destination, query.origin, query.returnDate]);
  return Array.isArray(value) && value.length === expected.length && value.every((leg, index) => {
    const row = object(leg);
    return typeof row.origin === "string" && row.origin.toUpperCase() === expected[index][0]
      && typeof row.destination === "string" && row.destination.toUpperCase() === expected[index][1]
      && row.departureDate === expected[index][2];
  });
}

function criteriaDigest(input: Pick<Search, "type" | "origin" | "destination" | "query"> & Partial<Pick<Search, "checkIn" | "checkOut">>) {
  const query = object(input.query);
  const origin = comparable(input.origin);
  const destination = comparable(input.destination);
  if (!destination) return null;
  let fields: unknown[];

  switch (input.type) {
    case "FLIGHT": {
      const flight = canonicalFlightPriceAlertQuerySchema.safeParse({ ...query,
        origin: query.origin ?? input.origin, destination: query.destination ?? input.destination,
        returnDate: query.returnDate === "" ? undefined : query.returnDate,
        adults: query.adults ?? query.travelers, children: query.children ?? 0, infants: query.infants ?? 0,
        cabinClass: query.cabinClass ?? "economy", currency: query.currency ?? "USD",
      });
      if (!flight.success || comparable(flight.data.origin) !== origin || comparable(flight.data.destination) !== destination
        || !matchFlightLegs(query.legs, flight.data)) return null;
      const f = flight.data;
      fields = [f.tripType, origin, destination, f.departureDate, f.returnDate ?? null, f.cabinClass, f.adults, f.children, f.infants, f.travelers];
      break;
    }
    case "HOTEL": {
      const checkIn = input.checkIn?.toISOString().slice(0, 10);
      const checkOut = input.checkOut?.toISOString().slice(0, 10);
      if ((checkIn && query.checkIn !== undefined && query.checkIn !== checkIn)
        || (checkOut && query.checkOut !== undefined && query.checkOut !== checkOut)) return null;
      const hotel = hotelQuery.safeParse({ ...query, destination: query.destination ?? input.destination,
        checkIn: checkIn ?? query.checkIn, checkOut: checkOut ?? query.checkOut });
      if (!hotel.success || destination !== comparable(hotel.data.destination)) return null;
      const h = hotel.data;
      const { adults, children } = hotelOccupancy(h);
      if (adults < 1 || children < 0 || adults + children !== h.guests) return null;
      const composition = h.roomComposition ?? (h.rooms === 1 ? [{ adults, children }] : undefined);
      if (composition && (composition.length !== h.rooms || composition.reduce((sum, room) => sum + room.adults, 0) !== adults
        || composition.reduce((sum, room) => sum + room.children, 0) !== children)) return null;
      fields = [destination, h.checkIn, h.checkOut, adults, children, h.rooms, h.petFriendly ?? false,
        composition?.map(room => [room.adults, room.children]) ?? null];
      break;
    }
    case "CAR": {
      const car = canonicalCarPriceAlertQuerySchema.safeParse({ ...query, pickupLocation: query.pickupLocation ?? input.origin,
        dropoffLocation: query.dropoffLocation ?? input.destination,
        driverAge: typeof query.driverAge === "number" ? String(query.driverAge) : query.driverAge,
      });
      if (!car.success || comparable(car.data.pickupLocation) !== origin || comparable(car.data.dropoffLocation) !== destination) return null;
      const c = car.data;
      fields = [origin, destination, c.pickupDate, c.pickupTime, c.dropoffDate, c.dropoffTime, c.driverAge];
      break;
    }
    default: return null;
  }
  return createHash("sha256").update(JSON.stringify(["price-alert-search-criteria-v1", input.type, ...fields])).digest("hex");
}

export function priceAlertMatchesRecordedSearch(search: Search, alert: Alert) {
  const digest = criteriaDigest(alert);
  return digest !== null && search.type === alert.type && criteriaDigest(search) === digest;
}

function safeAmount(value: Monetary | undefined) {
  const parsed = moneySchema.safeParse(value?.toString());
  return parsed.success ? parsed.data : null;
}

/** Freeze criteria identity and display terms only for a scoped exact mutation.
 * Dates, locations, query JSON and property labels are excluded from the copy. */
export function priceAlertVerificationSnapshot(alert: Alert & { mode: string; currency: string; targetPrice?: Monetary; baselinePrice?: Monetary }): PriceAlertVerificationSnapshot | null {
  const digest = criteriaDigest(alert);
  if (!digest) return null;
  const query = object(alert.query);
  const resultEvidence = alert.type === "HOTEL" && query.hotelId !== undefined ? { resultId: query.hotelId }
    : alert.type === "CAR" ? query.offer : undefined;
  const parsed = snapshotSchema.safeParse({ version: 1, type: alert.type, criteriaDigest: digest, resultEvidence,
    mode: alert.mode, currency: alert.currency, targetPrice: safeAmount(alert.targetPrice), baselinePrice: safeAmount(alert.baselinePrice) });
  return parsed.success ? parsed.data : null;
}

export function readPriceAlertVerificationSnapshot(value: unknown) {
  const parsed = snapshotSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function priceAlertSnapshotMatchesRecordedSearch(search: Search, snapshot: PriceAlertVerificationSnapshot) {
  return search.type === snapshot.type && criteriaDigest(search) === snapshot.criteriaDigest;
}
