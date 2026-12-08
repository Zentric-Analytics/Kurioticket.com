export type HotelPriceAlertRoom = { adults: number; children: number };

export type HotelPriceAlertCriteria = {
  destination: string;
  checkIn: string;
  checkOut: string;
  guests: number;
  rooms: number;
  adults?: number;
  children?: number;
  petFriendly?: boolean;
  roomComposition?: HotelPriceAlertRoom[];
};

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !isoDate.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value)) return value as Record<string, unknown>;
}

function integerBetween(value: unknown, minimum: number, maximum: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= minimum && value <= maximum;
}

export function readHotelPriceAlertRoomComposition(value: unknown): HotelPriceAlertRoom[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > 6) return null;
  const rooms: HotelPriceAlertRoom[] = [];
  for (const entry of value) {
    const room = record(entry);
    if (!room || !integerBetween(room.adults, 1, 12) || !integerBetween(room.children, 0, 11)) return null;
    rooms.push({ adults: room.adults, children: room.children });
  }
  return rooms;
}

export function copyHotelPriceAlertCriteria(criteria: HotelPriceAlertCriteria): HotelPriceAlertCriteria {
  const { destination, checkIn, checkOut, guests, rooms, adults, children, petFriendly, roomComposition } = criteria;
  return {
    destination: destination.trim(), checkIn, checkOut, guests, rooms,
    ...(adults === undefined ? {} : { adults }),
    ...(children === undefined ? {} : { children }),
    ...(petFriendly === undefined ? {} : { petFriendly }),
    ...(roomComposition === undefined ? {} : { roomComposition: roomComposition.map(room => ({ adults: room.adults, children: room.children })) }),
  };
}

function effectiveOccupancy(criteria: HotelPriceAlertCriteria) {
  const composition = criteria.roomComposition;
  const childrenFromRooms = composition?.reduce((total, room) => total + room.children, 0);
  const children = criteria.children ?? (criteria.adults === undefined
    ? childrenFromRooms ?? 0 : criteria.guests - criteria.adults);
  const adults = criteria.adults ?? criteria.guests - children;
  return { adults, children, childrenFromRooms };
}

/** Validate stored criteria without filling omitted fields or imposing a new date cutoff. */
export function readHotelPriceAlertCriteria(value: unknown): HotelPriceAlertCriteria | null {
  const query = record(value);
  if (!query) return null;
  const { destination: rawDestination, checkIn, checkOut, guests, rooms, adults, children, petFriendly } = query;
  const destination = typeof rawDestination === "string" ? rawDestination.trim() : "";
  if (destination.length < 2 || destination.length > 120
    || !calendarDate(checkIn) || !calendarDate(checkOut) || checkOut <= checkIn
    || !integerBetween(guests, 1, 12) || !integerBetween(rooms, 1, 6)
    || (adults !== undefined && !integerBetween(adults, 1, 12)) || (children !== undefined && !integerBetween(children, 0, 11))
    || (petFriendly !== undefined && typeof petFriendly !== "boolean")) return null;

  const roomComposition = query.roomComposition === undefined ? undefined : readHotelPriceAlertRoomComposition(query.roomComposition);
  if (roomComposition === null || (roomComposition && roomComposition.length !== rooms)) return null;
  const criteria = copyHotelPriceAlertCriteria({ destination, checkIn, checkOut, guests, rooms, adults, children, petFriendly, roomComposition });
  const occupancy = effectiveOccupancy(criteria);
  if (occupancy.adults < 1 || occupancy.children < 0 || occupancy.adults + occupancy.children !== guests) return null;
  if (roomComposition && (occupancy.childrenFromRooms !== occupancy.children
    || roomComposition.reduce((total, room) => total + room.adults, 0) !== occupancy.adults)) return null;
  return criteria;
}

export function hotelPriceAlertCriteriaFields(value: unknown) {
  const criteria = readHotelPriceAlertCriteria(value);
  if (!criteria) return null;
  const { adults, children } = effectiveOccupancy(criteria);
  // Comparison uses the original search defaults for legacy inputs. An
  // unspecified multi-room allocation carries no evidence of a specific split.
  const composition = criteria.roomComposition ?? (criteria.rooms === 1 ? [{ adults, children }] : undefined);
  return [criteria.destination.toLowerCase(), criteria.checkIn, criteria.checkOut, adults, children, criteria.rooms,
    criteria.petFriendly ?? false, composition?.map(room => [room.adults, room.children]) ?? null] as const;
}

export function hotelPriceAlertCriteriaKey(value: unknown) {
  const fields = hotelPriceAlertCriteriaFields(value);
  return fields && JSON.stringify(fields);
}
