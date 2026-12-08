export type RouteValue = string | string[] | undefined;
import { addCalendarDays, localDateFromIso, localIsoDate } from "./localDateModel";
export { addCalendarDays, localDateFromIso, localIsoDate } from "./localDateModel";
import type { HotelDestinationSuggestion } from "../../api/travelApi";
export type HotelForm = { destination: string; destinationLocation?: string; checkIn: string; checkOut: string; guests: number; rooms: number; adults?: number; children?: number; petFriendly?: boolean; roomComposition?: Array<{adults:number;children:number}> };
export type HotelFormErrors = Partial<Record<keyof HotelForm, string>>;

export const HOTEL_LIMITS = { guests: { min: 1, max: 12 }, rooms: { min: 1, max: 6 } } as const;
export function isValidHotelOccupancy(guests: number, rooms: number) {
  return (
    Number.isInteger(guests)
    && guests >= HOTEL_LIMITS.guests.min
    && guests <= HOTEL_LIMITS.guests.max
    && Number.isInteger(rooms)
    && rooms >= HOTEL_LIMITS.rooms.min
    && rooms <= HOTEL_LIMITS.rooms.max
    && rooms <= guests
  );
}
export const firstParam = (value: RouteValue) => (Array.isArray(value) ? value[0] : value) ?? "";

/** Expo merges route parameters. Explicit empty values clear superseded occupancy. */
export function hotelSearchOccupancyRoutePatch(params: Record<string, RouteValue>) {
  return {
    adults: firstParam(params.adults), children: firstParam(params.children),
    petFriendly: firstParam(params.petFriendly), roomComposition: firstParam(params.roomComposition),
  };
}

export function hotelSearchOccupancyParams(params: Record<string, RouteValue>) {
  return Object.fromEntries(Object.entries(hotelSearchOccupancyRoutePatch(params)).filter(([, value]) => value !== ""));
}

export const defaultHotelDates = (today = new Date()) => {
  const todayIso = localIsoDate(today);
  return { checkIn: addCalendarDays(todayIso, 14), checkOut: addCalendarDays(todayIso, 17) };
};
const integer = (value: RouteValue) => /^\d+$/.test(firstParam(value)) ? Number(firstParam(value)) : undefined;

export function initializeHotelForm(params: Record<string, RouteValue>, today = new Date()): { form: HotelForm; notice?: string } {
  const defaults = defaultHotelDates(today);
  const todayIso = localIsoDate(today);
  const incomingCheckIn = firstParam(params.checkIn);
  const incomingCheckOut = firstParam(params.checkOut);
  const validDates = Boolean(localDateFromIso(incomingCheckIn) && localDateFromIso(incomingCheckOut) && incomingCheckIn >= todayIso && incomingCheckOut > incomingCheckIn);
  const guests = integer(params.guests);
  const rooms = integer(params.rooms);
  const validCounts = guests !== undefined && rooms !== undefined && isValidHotelOccupancy(guests, rooms);
  const hadInvalid = Boolean((incomingCheckIn || incomingCheckOut) && !validDates) || Boolean((firstParam(params.guests) || firstParam(params.rooms)) && !validCounts);
  const destinationLocation = firstParam(params.destinationLocation);
  let roomComposition: HotelForm["roomComposition"];
  const encodedRooms = firstParam(params.roomComposition);
  if (encodedRooms) {
    try {
      const parsed: unknown = JSON.parse(encodedRooms);
      if (Array.isArray(parsed) && parsed.length === rooms && parsed.every((room) =>
        room && Number.isInteger(room.adults) && room.adults >= 1 &&
        Number.isInteger(room.children) && room.children >= 0) &&
        parsed.reduce((sum, room) => sum + room.adults + room.children, 0) === guests) {
        roomComposition = parsed;
      }
    } catch { /* Invalid saved input cannot become provider criteria. */ }
  }
  const adults = integer(params.adults);
  const children = integer(params.children);
  return {
    form: { destination: firstParam(params.destination), ...(roomComposition ? { roomComposition } : {}), ...(adults === undefined ? {} : { adults }), ...(children === undefined ? {} : { children }), ...(firstParam(params.petFriendly)?{petFriendly:firstParam(params.petFriendly)==="true"}:{}), ...(destinationLocation ? { destinationLocation } : {}), ...(validDates ? { checkIn: incomingCheckIn, checkOut: incomingCheckOut } : defaults), guests: validCounts ? guests! : 2, rooms: validCounts ? rooms! : 1 },
    notice: hadInvalid ? "Some search details were invalid, so safe defaults were used." : undefined,
  };
}

export function validateHotelForm(form: HotelForm, today = new Date()): HotelFormErrors {
  const errors: HotelFormErrors = {};
  if (!form.destination.trim()) errors.destination = "Enter a hotel destination.";
  if (!localDateFromIso(form.checkIn) || form.checkIn < localIsoDate(today)) errors.checkIn = "Choose a valid current or future check-in date.";
  if (!localDateFromIso(form.checkOut) || form.checkOut <= form.checkIn) errors.checkOut = "Choose a check-out date after check-in.";
  const validGuests = Number.isInteger(form.guests) && form.guests >= HOTEL_LIMITS.guests.min && form.guests <= HOTEL_LIMITS.guests.max;
  const validRooms = Number.isInteger(form.rooms) && form.rooms >= HOTEL_LIMITS.rooms.min && form.rooms <= HOTEL_LIMITS.rooms.max;
  if (!validGuests) errors.guests = "Choose between 1 and 12 guests.";
  if (!validRooms) errors.rooms = "Choose between 1 and 6 rooms.";
  if (validGuests && validRooms && !isValidHotelOccupancy(form.guests, form.rooms)) errors.rooms = "Choose no more rooms than guests.";
  return errors;
}
export const changeGuests = (form: HotelForm, delta: number): HotelForm => {
  const guests = Math.max(HOTEL_LIMITS.guests.min, Math.min(HOTEL_LIMITS.guests.max, form.guests + delta));
  return { ...form, guests };
};
export const changeRooms = (form: HotelForm, delta: number): HotelForm => ({ ...form, rooms: Math.max(HOTEL_LIMITS.rooms.min, Math.min(HOTEL_LIMITS.rooms.max, form.rooms + delta)) });
export const countLabel = (count: number, singular: string) => `${count} ${singular}${count === 1 ? "" : "s"}`;
export const hotelSearchParams = (form: HotelForm) => ({ destination: form.destination.trim(), ...(form.destinationLocation ? { destinationLocation: form.destinationLocation } : {}), checkIn: form.checkIn, checkOut: form.checkOut, guests: String(form.guests), rooms: String(form.rooms), ...(form.adults === undefined ? {} : { adults: String(form.adults) }), ...(form.children === undefined ? {} : { children: String(form.children) }), ...(form.petFriendly!==undefined?{petFriendly:String(form.petFriendly)}:{}), ...(form.roomComposition?{roomComposition:JSON.stringify(form.roomComposition)}:{}) });

export function hotelFormPartyCounts(form: HotelForm) {
  const children = form.children ?? (form.adults === undefined
    ? form.roomComposition?.reduce((sum, room) => sum + room.children, 0) ?? 0
    : form.guests - form.adults);
  return { adults: form.adults ?? form.guests - children, children };
}

export function updateHotelFormOccupancy(form: HotelForm, draft: { adults: number; children: number; rooms: number; petFriendly: boolean }): HotelForm {
  const party = hotelFormPartyCounts(form);
  const composition = form.roomComposition;
  const roomComposition = composition?.length === draft.rooms
    && composition.reduce((sum, room) => sum + room.adults, 0) === draft.adults
    && composition.reduce((sum, room) => sum + room.children, 0) === draft.children ? composition : undefined;
  return {
    ...form,
    guests: draft.adults + draft.children,
    rooms: draft.rooms,
    ...(party.adults === draft.adults && party.children === draft.children ? {} : { adults: draft.adults, children: draft.children }),
    ...((form.petFriendly ?? false) === draft.petFriendly ? {} : { petFriendly: draft.petFriendly }),
    roomComposition,
  };
}

export function editedHotelStayParams(next: Pick<HotelForm, "destination" | "checkIn" | "checkOut" | "guests" | "rooms">,
  original: Pick<HotelForm, "guests" | "rooms">, params: Record<string, RouteValue>) {
  const { petFriendly, ...party } = hotelSearchOccupancyParams(params);
  return {
    ...hotelSearchParams(next),
    ...(next.guests === original.guests && next.rooms === original.rooms ? party : {}),
    ...(petFriendly ? { petFriendly } : {}),
  };
}

/** Clear stale provider destination IDs when replacing an edited Hotel Results search in place. */
export function hotelSearchRouteParamPatch(next: Record<string, string | undefined>): Record<string, string | undefined> {
  return { ...next, ...hotelSearchOccupancyRoutePatch(next), destinationId: undefined, destinationLocation: next.destinationLocation || undefined };
}

/** Keep the provider binding server-authenticated while carrying the selected place through native navigation. */
export function hotelDestinationLocation(suggestion: HotelDestinationSuggestion, destination = suggestion.searchValue) {
  const canonical = suggestion.canonical;
  if (!canonical?.selectionToken || canonical.submittedValue.trim() !== destination.trim()) return undefined;
  return JSON.stringify({
    id: canonical.id,
    kind: canonical.kind,
    primaryLabel: canonical.primaryLabel || suggestion.name,
    supportingLabel: canonical.supportingLabel || [suggestion.region, suggestion.country].filter(Boolean).join(", "),
    submittedValue: canonical.submittedValue,
    providerBindings: [],
    verification: canonical.verification ?? "catalogue-only",
    selectionToken: canonical.selectionToken,
  });
}
