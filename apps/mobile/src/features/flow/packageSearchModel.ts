export type PackageMode = "hotel-flight" | "flight-car" | "hotel-car" | "hotel-flight-car";

export const packageModes = [
  { value: "hotel-flight", label: "Flight + Hotel" },
  { value: "flight-car", label: "Flight + Car" },
  { value: "hotel-car", label: "Hotel + Car" },
  { value: "hotel-flight-car", label: "Flight + Hotel + Car" },
] as const satisfies readonly { value: PackageMode; label: string }[];

export const includedProducts = (mode: PackageMode) => ({
  flight: mode !== "hotel-car",
  hotel: mode !== "flight-car",
  car: mode !== "hotel-flight",
});

export type PackageSearch = {
  mode: PackageMode;
  origin: string; originCode: string; destination: string; destinationCode: string;
  startDate: string; endDate: string;
  adults: number; children: number; infants: number; rooms: number; petFriendly: boolean;
  cabin: "economy" | "business" | "first";
  carPickupLocation: string; carPickupDate: string; carReturnDate: string;
  carPickupTime: string; carReturnTime: string; carDriverAge: number;
  stayDestinationLinked: boolean; stayDatesLinked: boolean; carPickupLinked: boolean; carDatesLinked: boolean;
};

export const createPackageSearch = (): PackageSearch => ({
  mode: "hotel-flight", origin: "", originCode: "", destination: "", destinationCode: "",
  startDate: "", endDate: "", adults: 1, children: 0, infants: 0, rooms: 1,
  petFriendly: false, cabin: "economy", carPickupLocation: "", carPickupDate: "", carReturnDate: "",
  carPickupTime: "10:00", carReturnTime: "10:00", carDriverAge: 30,
  stayDestinationLinked: true, stayDatesLinked: true, carPickupLinked: true, carDatesLinked: true,
});

export function applyPackageDestination(search: PackageSearch, destination: string, code = ""): PackageSearch {
  return { ...search, destination, destinationCode: code,
    ...(search.carPickupLinked ? { carPickupLocation: destination } : {}) };
}

export function swapPackageAirports(search: PackageSearch): PackageSearch {
  const previousOrigin = search.origin;
  const previousOriginCode = search.originCode;
  return applyPackageDestination(
    {
      ...search,
      origin: search.destination,
      originCode: search.destinationCode,
    },
    previousOrigin,
    previousOriginCode,
  );
}

export function applyPackageDates(search: PackageSearch, startDate: string, endDate: string): PackageSearch {
  return { ...search, startDate, endDate,
    ...(search.carDatesLinked ? { carPickupDate: startDate, carReturnDate: endDate } : {}) };
}

export function transitionPackageMode(search: PackageSearch, mode: PackageMode): PackageSearch {
  const next = { ...search, mode };
  return {
    ...next,
    ...(next.carPickupLinked ? { carPickupLocation: next.destination } : {}),
    ...(next.carDatesLinked ? { carPickupDate: next.startDate, carReturnDate: next.endDate } : {}),
  };
}

export function updatePackageParty(search: PackageSearch, change: Partial<Pick<PackageSearch, "adults" | "children" | "infants" | "rooms" | "petFriendly">>): PackageSearch {
  const includesFlight = includedProducts(search.mode).flight;
  const maximum = includesFlight ? 9 : 12;
  let adults = Math.max(1, Math.min(maximum, change.adults ?? search.adults));
  let children = Math.max(0, change.children ?? search.children);
  let infants = Math.max(0, change.infants ?? search.infants);
  const overflow = Math.max(0, adults + children + infants - maximum);
  if (overflow) children = Math.max(0, children - overflow);
  infants = Math.min(infants, adults, Math.max(0, maximum - adults - children));
  return { ...search, ...change, adults, children, infants, rooms: Math.max(1, Math.min(6, change.rooms ?? search.rooms)) };
}

const isoDate = /^\d{4}-\d{2}-\d{2}$/;
export function validatePackageSearch(search: PackageSearch, today = new Date().toISOString().slice(0, 10)) {
  const included = includedProducts(search.mode);
  if (!search.destination.trim() || !isoDate.test(search.startDate) || !isoDate.test(search.endDate) || search.startDate < today || search.endDate <= search.startDate) return false;
  if (!Number.isInteger(search.adults) || search.adults < 1 || search.children < 0 || search.infants < 0) return false;
  if (included.flight && (!/^[A-Z]{3}$/.test(search.originCode) || !/^[A-Z]{3}$/.test(search.destinationCode) || search.adults + search.children + search.infants > 9 || search.infants > search.adults)) return false;
  if (included.hotel && (!Number.isInteger(search.rooms) || search.rooms < 1 || search.rooms > 6)) return false;
  if (included.car && (!search.carPickupLocation.trim() || !search.carPickupDate || !search.carReturnDate || search.carDriverAge < 18 || search.carDriverAge > 70)) return false;
  return true;
}

export function packageRouteParams(search: PackageSearch): Record<string, string> {
  return Object.fromEntries(Object.entries(search).map(([key, value]) => [key, String(value)]));
}

export function readPackageRouteParams(params: Record<string, string | string[] | undefined>): PackageSearch {
  const base = createPackageSearch();
  const read = (key: keyof PackageSearch) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const readNumber = (key: keyof PackageSearch, fallback: number) => {
    const value = read(key);
    return value && /^\d+$/.test(value) ? Number(value) : fallback;
  };
  const readBoolean = (key: keyof PackageSearch, fallback: boolean) => {
    const value = read(key);
    if (value === "true") return true;
    if (value === "false") return false;
    return fallback;
  };
  const mode = packageModes.find(option => option.value === read("mode"))?.value ?? base.mode;
  const cabin = read("cabin");
  return {
    ...base,
    mode,
    cabin: cabin === "business" || cabin === "first" ? cabin : base.cabin,
    origin: read("origin") ?? base.origin,
    originCode: read("originCode") ?? base.originCode,
    destination: read("destination") ?? base.destination,
    destinationCode: read("destinationCode") ?? base.destinationCode,
    startDate: read("startDate") ?? base.startDate,
    endDate: read("endDate") ?? base.endDate,
    adults: readNumber("adults", base.adults),
    children: readNumber("children", base.children),
    infants: readNumber("infants", base.infants),
    rooms: readNumber("rooms", base.rooms),
    petFriendly: readBoolean("petFriendly", base.petFriendly),
    carPickupLocation: read("carPickupLocation") ?? base.carPickupLocation,
    carPickupDate: read("carPickupDate") ?? base.carPickupDate,
    carReturnDate: read("carReturnDate") ?? base.carReturnDate,
    carPickupTime: read("carPickupTime") ?? base.carPickupTime,
    carReturnTime: read("carReturnTime") ?? base.carReturnTime,
    carDriverAge: readNumber("carDriverAge", base.carDriverAge),
    stayDestinationLinked: readBoolean("stayDestinationLinked", base.stayDestinationLinked),
    stayDatesLinked: readBoolean("stayDatesLinked", base.stayDatesLinked),
    carPickupLinked: readBoolean("carPickupLinked", base.carPickupLinked),
    carDatesLinked: readBoolean("carDatesLinked", base.carDatesLinked),
  };
}

export function packageApiPayload(search: PackageSearch) {
  return {
    mode: search.mode,
    flightTripType: "round-trip",
    flightOriginText: search.origin,
    flightOriginCode: search.originCode,
    flightDestinationText: search.destination,
    flightDestinationCode: search.destinationCode,
    flightDepartureDate: search.startDate,
    flightReturnDate: search.endDate,
    sharedDestination: search.destination,
    sharedTravelStartDate: search.startDate,
    sharedTravelEndDate: search.endDate,
    flightAdults: search.adults,
    flightChildren: search.children,
    flightInfants: search.infants,
    flightCabinClass: search.cabin,
    hotelDestination: search.destination,
    hotelCheckIn: search.startDate,
    hotelCheckOut: search.endDate,
    hotelAdults: search.adults,
    hotelChildren: search.children,
    hotelRooms: search.rooms,
    hotelPetFriendly: search.petFriendly,
    carPickupLocation: search.carPickupLocation,
    carReturnToDifferentLocation: false,
    carReturnLocation: "",
    carPickupDate: search.carPickupDate,
    carReturnDate: search.carReturnDate,
    carPickupTime: search.carPickupTime,
    carReturnTime: search.carReturnTime,
    carDriverAge: String(search.carDriverAge),
    stayDestinationLinked: search.stayDestinationLinked,
    stayDatesLinked: search.stayDatesLinked,
    carPickupLinked: search.carPickupLinked,
    carDatesLinked: search.carDatesLinked,
  };
}
