import { airlines } from "@/data/airlines";
import { airports } from "@/shared/airports";
import { carFilterGroups } from "@/lib/cars/carFilterPresentation";
import { journeyFilterSelectionGroups, type JourneyFilterSelection, type JourneyFilterSelectionGroup } from "@/lib/search-journey";

type Options = Partial<Record<JourneyFilterSelectionGroup, readonly string[]>>;
const airportCodes = airports.map(({ code }) => code);
const flightOptions: Options = {
  stops: ["0", "1", "2+", "nonstop", "one", "twoPlus"],
  airlines: airlines.flatMap(({ code, name }) => [code, name]),
  airports: airportCodes, fromAirports: airportCodes, toAirports: airportCodes,
  baggage: ["included"], cancellation: ["refundable"],
  quality: ["wifi", "power", "entertainment", "comfort", "refundable"],
};
const hotelOptions: Options = {
  stars: ["1", "2", "3", "4", "5"],
  propertyTypes: ["hotel", "apartment", "resort", "suite", "inn", "hostel", "villa"],
  roomTypes: ["single-room", "double-room", "twin-room", "family-room", "suite", "standard-room", "deluxe-room", "studio"],
  bedTypes: ["twin-beds", "double-bed", "queen-bed", "king-bed"],
  meals: ["room-only", "half-board", "full-board", "all-inclusive"],
  cancellation: ["free-cancellation", "flexible-cancellation", "policy-available"],
  facilities: ["wifi", "breakfast", "pool", "spa", "airportShuttle", "parking", "petFriendly", "evCharging", "fitness", "workspace",
    "quietRooms", "frontDesk", "lateCheckIn", "kitchenette", "bikeStorage", "courtyard", "lounge", "restaurant", "bar", "airConditioning"],
};

/** Report an exact selection only when every entry has an approved identifier.
 * Unverified supplier facets leave the applied-filter action and group intact.
 */
export function safeJourneyFilterSelections(input: unknown, product: string | null): JourneyFilterSelection[] | undefined {
  if (!Array.isArray(input) || input.length > 20) return undefined;
  if (product !== "FLIGHT" && product !== "HOTEL" && product !== "CAR") return undefined;
  const selections: JourneyFilterSelection[] = [];
  for (const choice of input) {
    if (!choice || typeof choice !== "object" || Array.isArray(choice)) return undefined;
    const { group, option } = choice as Record<string, unknown>;
    const key = journeyFilterSelectionGroups.find(candidate => candidate === group);
    if (!key || typeof option !== "string") return undefined;
    const known = product === "CAR"
      ? carFilterGroups.some(candidate => candidate.id === key && candidate.options.some(entry => entry.id === option))
      : (product === "FLIGHT" ? flightOptions : hotelOptions)[key]?.includes(option);
    if (!known) return undefined;
    selections.push({ group: key, option });
  }
  return selections;
}
