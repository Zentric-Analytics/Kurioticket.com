import type { CarResult, FlightResult, HotelResult } from "../../api/travelApi";
import { isValidHotelOccupancy } from "./hotelSearchModel";
import { isHotelTodayOrFutureLocalDate, localIsoDate } from "./localDateModel";

export type Product = "flight" | "hotel" | "car";
export type SearchPlan = { key: string; payload: Record<string, unknown>; summary: string };
const text = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)?.trim() || "";
const integer = (value: string, fallback: number) => value === "" ? fallback : /^\d+$/.test(value) ? Number(value) : -1;
const isoDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
const clockTime = (value: string) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
const httpsUrl = (value?: string | null) => Boolean(value && /^https:\/\/[^/\s]+(?:\/|$)/i.test(value));
const safeImage = (value?: string | null) => !value || httpsUrl(value) || /^\/(?!\/)[^\s]+/.test(value);
const safeFlightAirportCode = (value: unknown) => typeof value === "string" && /^[A-Z0-9]{3}$/.test(value);
const parseLocationTarget = (value: string) => {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined;
    const target = parsed as Record<string, unknown>;
    return typeof target.id === "string" && typeof target.kind === "string" && typeof target.primaryLabel === "string" && typeof target.submittedValue === "string"
      ? target
      : undefined;
  } catch {
    return undefined;
  }
};
const safeAction = (result: FlightResult | HotelResult | CarResult) => {
  const action = result.searchPolicy?.action;
  return Boolean(action && (!action.enabled || (action.kind === "internal-detail" ? /^\/(?:flights|hotels|cars)\/details\/[^/]/.test(action.href) : httpsUrl(action.href))));
};
const future = (value: string, now = new Date()) => isoDate(value) && value >= now.toISOString().slice(0, 10);

export function buildSearchPlan(product: Product, params: Record<string, string | string[] | undefined>, now = new Date()): { plan?: SearchPlan; error?: string } {
  if (product === "flight") {
    const tripType = text(params.tripType) || "round-trip";
    const origin = (text(params.origin) || text(params.from)).toUpperCase();
    const destination = (text(params.destination) || text(params.to)).toUpperCase();
    const departureDate = text(params.departureDate);
    const returnDate = text(params.returnDate);
    const adults = integer(text(params.adults) || text(params.travelers), 1);
    const children = integer(text(params.children), 0);
    const infants = integer(text(params.infants), 0);
    const cabinClass = (text(params.cabinClass) || text(params.cabin) || "economy").toLowerCase().replace(/_/g, "-").replace(/\s+/g, "-");
    const requestedCurrency = text(params.currency).toUpperCase();
    const currency = /^[A-Z]{3}$/.test(requestedCurrency) ? requestedCurrency : "USD";
    if (!["round-trip", "one-way", "multi-city"].includes(tripType)) return { error: "Choose a supported trip type." };
    if (tripType === "multi-city") {
      const legCount = integer(text(params.legCount), -1);
      if (legCount < 2 || legCount > 5) return { error: "Choose between two and five flights." };
      const legs = Array.from({ length: legCount }, (_, index) => ({ origin: text(params[`origin${index + 1}`]).toUpperCase(), ...(parseLocationTarget(text(params[`originLocation${index + 1}`])) ? {originLocation:parseLocationTarget(text(params[`originLocation${index + 1}`]))}:{}), ...(parseLocationTarget(text(params[`destinationLocation${index + 1}`])) ? {destinationLocation:parseLocationTarget(text(params[`destinationLocation${index + 1}`]))}:{}), destination: text(params[`destination${index + 1}`]).toUpperCase(), departureDate: text(params[`departureDate${index + 1}`]) }));
      let previous = "";
      for (const leg of legs) { if (!/^[A-Z0-9]{3}$/.test(leg.origin) || !/^[A-Z0-9]{3}$/.test(leg.destination) || leg.origin === leg.destination) return { error: "Choose different valid airports for every flight." }; if (!future(leg.departureDate, now)) return { error: "Choose valid future departure dates." }; if (previous && leg.departureDate < previous) return { error: "Choose chronological flight dates." }; previous = leg.departureDate; }
      if (adults < 1 || adults > 9 || children < 0 || infants < 0 || adults + children + infants > 9) return { error: "Choose valid traveler counts." };
      if (!["economy", "premium-economy", "business", "first"].includes(cabinClass)) return { error: "Choose a supported cabin class." };
      const payload = { tripType, legs, origin: legs[0].origin, destination: legs.at(-1)!.destination, departureDate: legs[0].departureDate, adults, children, infants, travelers: adults + children + infants, cabinClass, currency };
      return { plan: { payload, key: JSON.stringify(["flight", tripType, legs, adults, children, infants, cabinClass, currency]), summary: `${legCount} flights · ${legs[0].origin} → ${legs.at(-1)!.destination} · ${legs[0].departureDate}` } };
    }
    if (!/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination) return { error: "Choose different valid origin and destination airports." };
    if (!future(departureDate, now)) return { error: "Choose a valid future departure date." };
    if (tripType === "round-trip" && (!future(returnDate, now) || returnDate <= departureDate)) return { error: "Choose a return date after departure." };
    if (adults < 1 || adults > 9 || children < 0 || infants < 0 || adults + children + infants > 9) return { error: "Choose valid traveler counts." };
    if (!["economy", "premium-economy", "business", "first"].includes(cabinClass)) return { error: "Choose a supported cabin class." };
    const payload = { tripType, origin, destination, ...(parseLocationTarget(text(params.fromLocation)||text(params.originLocation)) ? {originLocation:parseLocationTarget(text(params.fromLocation)||text(params.originLocation))}:{}), ...(parseLocationTarget(text(params.toLocation)||text(params.destinationLocation)) ? {destinationLocation:parseLocationTarget(text(params.toLocation)||text(params.destinationLocation))}:{}), departureDate, ...(tripType === "round-trip" ? { returnDate } : {}), adults, children, infants, travelers: adults + children + infants, cabinClass, currency };
    return { plan: { payload, key: JSON.stringify(["flight", ...Object.values(payload)]), summary: `${origin} → ${destination} · ${departureDate}` } };
  }
  if (product === "hotel") {
    let roomComposition: unknown;
    if (text(params.roomComposition)) {
      try { roomComposition = JSON.parse(text(params.roomComposition)); } catch { return { error: "Choose valid room composition." }; }
      if (!Array.isArray(roomComposition)) return { error: "Choose valid room composition." };
    }
    const destinationId = text(params.destinationId);
    const destinationLocation = parseLocationTarget(text(params.destinationLocation));
    const destination = text(params.destination);
    const checkIn = text(params.checkIn); const checkOut = text(params.checkOut);
    const guestsValue = text(params.guests); const roomsValue = text(params.rooms);
    const guests = integer(guestsValue, 2); const rooms = integer(roomsValue, 1);
    const adults = text(params.adults); const children = text(params.children);
    if (!destination) return { error: "Enter a hotel destination." };
    if (!checkIn || !checkOut || !guestsValue || !roomsValue) return { error: "Complete your stay dates, guests, and rooms." };
    const minimumLocalIso = localIsoDate(now);
    if (!isHotelTodayOrFutureLocalDate(checkIn, minimumLocalIso) || !isHotelTodayOrFutureLocalDate(checkOut, minimumLocalIso) || checkOut <= checkIn) return { error: "Choose valid check-in and check-out dates." };
    if (!isValidHotelOccupancy(guests, rooms)) return { error: "Choose valid guest and room counts." };
    const payload = { ...(destinationId ? { destinationId } : {}), ...(destinationLocation ? { destinationLocation } : {}), destination, checkIn, checkOut, guests, rooms, ...(adults ? { adults: integer(adults, guests) } : {}), ...(children ? { children: integer(children, 0) } : {}), ...(text(params.petFriendly) ? {petFriendly:text(params.petFriendly)==="true"}:{}), ...(text(params.roomComposition) ? {roomComposition}: {}) };
    return { plan: { payload, key: JSON.stringify(["hotel", ...Object.values(payload)]), summary: `${destination} · ${checkIn} – ${checkOut}` } };
  }
  const pickupLocation = text(params.pickupLocation); const dropoffLocation = text(params.dropoffLocation) || pickupLocation;
  const pickupLocationTarget = parseLocationTarget(text(params.pickupLocationTarget));
  const dropoffLocationTarget = parseLocationTarget(text(params.dropoffLocationTarget)) || (dropoffLocation === pickupLocation ? pickupLocationTarget : undefined);
  const pickupDate = text(params.pickupDate); const dropoffDate = text(params.dropoffDate);
  const pickupTime = text(params.pickupTime) || "10:00"; const dropoffTime = text(params.dropoffTime) || "10:00";
  const driverAgeValue = text(params.driverAge);
  const anyDriverAge = driverAgeValue === "18-70";
  const driverAge = anyDriverAge ? 18 : integer(driverAgeValue, 30);
  if (!pickupLocation || !dropoffLocation) return { error: "Enter valid pickup and drop-off locations." };
  if (!future(pickupDate, now) || !future(dropoffDate, now) || !clockTime(pickupTime) || !clockTime(dropoffTime) || `${dropoffDate}T${dropoffTime}` <= `${pickupDate}T${pickupTime}`) return { error: "Choose a return date and time after pickup." };
  if (driverAge < 18 || driverAge > 70) return { error: "Enter a valid driver age from 18 to 70." };
  const payload = { pickupLocation, dropoffLocation, ...(pickupLocationTarget ? { pickupLocationTarget } : {}), ...(dropoffLocationTarget ? { dropoffLocationTarget } : {}), pickupDate, pickupTime, dropoffDate, dropoffTime, driverAge: anyDriverAge ? "18-70" : String(driverAge) };
  return { plan: { payload, key: JSON.stringify(["car", ...Object.values(payload)]), summary: `${pickupLocation} · ${pickupDate}` } };
}

export function validFlight(result: FlightResult, plan: SearchPlan) {
  void plan;
  return Boolean(
    result.id &&
    result.provider &&
    result.airlineName &&
    safeFlightAirportCode(result.originAirport) &&
    safeFlightAirportCode(result.destinationAirport) &&
    Number.isFinite(result.price) &&
    result.price >= 0 &&
    /^[A-Z]{3}$/.test(result.currency) &&
    !Number.isNaN(Date.parse(result.departureTime)) &&
    !Number.isNaN(Date.parse(result.arrivalTime)) &&
    safeImage(result.airlineLogo) &&
    safeAction(result)
  );
}
/** Transport and presentation safety only; result eligibility is server-owned. */
export function safeCanonicalHotelResult(result: HotelResult) {
  const baseIsSafe = Boolean(result.id && result.provider && result.name && safeImage(result.imageUrl) && safeAction(result));
  if (!baseIsSafe) return false;
  if (result.inventoryKind === "discovery") return result.totalPrice === undefined && result.pricePerNight === undefined && result.currency === undefined;
  return Boolean(Number.isFinite(result.totalPrice) && (result.totalPrice ?? -1) >= 0 && result.currency && /^[A-Z]{3}$/.test(result.currency));
}
/** Transport and presentation safety only; result eligibility is server-owned. */
export function safeCanonicalCarResult(result: CarResult) {
  return Boolean(result.id && result.rentalCompanyName && Array.isArray(result.offers) && result.offers.length && result.offers.every((offer) => Number.isFinite(offer.totalPrice) && offer.totalPrice >= 0 && /^[A-Z]{3}$/.test(offer.currency)) && safeImage(result.imageUrl) && safeAction(result));
}
export { httpsUrl };
