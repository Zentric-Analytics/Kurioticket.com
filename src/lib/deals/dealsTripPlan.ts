import { buildCarDetailsHref, carSearchUrlScalarKeys } from "@/lib/cars/carResults";
import { parseCarLocationTarget } from "@/lib/cars/carSearchLocationTarget";
import { driverAgeOptions } from "@/lib/cars/carsSearchUtils";
import type { CarSearchParams, LocationBoundCarSearchParams } from "@/lib/cars/types";
import { isValidIsoDate, type DealsPackageMode, type DealsSearch } from "./dealsSearchParams";
import { buildDealsInternalRedirectHref } from "./dealsProviderHandoff";
import {
  getGuidedDealsDownstreamProducts,
  getGuidedDealsProductOrder,
} from "./dealsGuidedJourneyOrder";
import {
  convertCurrencyAmount,
  type ExchangeRates,
} from "@/lib/currency/exchangeRates";

export const DEALS_TRIP_PLAN_VERSION = 1 as const;
export const DEALS_TRIP_PLAN_TTL_MS = 25 * 60 * 1000;
export type DealsTripPlanProduct = "flight" | "hotel" | "car";
export type DealsTripPlanFlight = {
  id: string;
  provider: string;
  airline: string;
  flightNumber?: string;
  origin: string;
  destination: string;
  departure: string;
  arrival: string;
  duration: string;
  sourcePrice: number;
  sourceCurrency: string;
  resultReceivedAt: number;
  detailsPath?: string;
};
export type DealsTripPlanHotel = {
  id: string;
  provider: string;
  name: string;
  location: string;
  checkIn: string;
  checkOut: string;
  roomOptionId?: string;
  roomType?: string;
  bedConfiguration?: string;
  mealPlan?: string;
  sourcePrice: number;
  sourceCurrency: string;
  resultReceivedAt: number;
  detailsPath?: string;
};
export type DealsTripPlanCar = {
  id: string;
  provider: string;
  rentalCompany: string;
  modelName: string;
  categoryLabel: string;
  pickupLocation: string;
  returnLocation: string;
  pickupDate: string;
  pickupTime: string;
  dropoffDate: string;
  dropoffTime: string;
  sourcePrice: number;
  sourceCurrency: string;
  resultReceivedAt: number;
  detailsPath: string;
};
export type DealsTripPlan = {
  version: 1;
  mode: DealsPackageMode;
  searchFingerprint: string;
  resultsPath: string;
  carsResultsPath?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  flight?: DealsTripPlanFlight;
  hotel?: DealsTripPlanHotel;
  car?: DealsTripPlanCar;
  opened: { flight?: number; hotel?: number; car?: number };
};

export function createDealsTripPlan(
  input: Pick<
    DealsTripPlan,
    "mode" | "searchFingerprint" | "resultsPath" | "carsResultsPath"
  >,
  now = Date.now(),
): DealsTripPlan {
  return {
    version: 1,
    ...input,
    createdAt: now,
    updatedAt: now,
    expiresAt: now + DEALS_TRIP_PLAN_TTL_MS,
    opened: {},
  };
}
export function updateDealsTripPlan(
  plan: DealsTripPlan,
  patch: Partial<Pick<DealsTripPlan, "flight" | "hotel" | "car">>,
  now = Date.now(),
): DealsTripPlan {
  return {
    ...plan,
    ...patch,
    updatedAt: now,
    expiresAt: Math.min(
      plan.createdAt + DEALS_TRIP_PLAN_TTL_MS,
      now + DEALS_TRIP_PLAN_TTL_MS,
    ),
  };
}
function withoutSelections(
  plan: DealsTripPlan,
  products: readonly DealsTripPlanProduct[],
  now: number,
): DealsTripPlan {
  const next = { ...plan, opened: { ...plan.opened }, updatedAt: now };
  for (const product of products) {
    delete next[product];
    delete next.opened[product];
  }
  return next;
}
function withoutSelectionAndDownstream(
  plan: DealsTripPlan,
  product: DealsTripPlanProduct,
  now: number,
) {
  return withoutSelections(
    plan,
    [product, ...getGuidedDealsDownstreamProducts(plan.mode, product)],
    now,
  );
}
export function replaceDealsHotelSelection(
  plan: DealsTripPlan,
  hotel: DealsTripPlanHotel,
  now = Date.now(),
): DealsTripPlan {
  return { ...withoutSelectionAndDownstream(plan, "hotel", now), hotel };
}
export const clearDealsTripPlanFromHotel = (
  plan: DealsTripPlan,
  now = Date.now(),
) => withoutSelectionAndDownstream(plan, "hotel", now);
export function replaceDealsFlightSelection(
  plan: DealsTripPlan,
  flight: DealsTripPlanFlight,
  now = Date.now(),
): DealsTripPlan {
  return { ...withoutSelectionAndDownstream(plan, "flight", now), flight };
}
export const clearDealsTripPlanFromFlight = (
  plan: DealsTripPlan,
  now = Date.now(),
) => withoutSelectionAndDownstream(plan, "flight", now);
export function replaceDealsCarSelection(
  plan: DealsTripPlan,
  car: DealsTripPlanCar,
  now = Date.now(),
): DealsTripPlan {
  return { ...withoutSelectionAndDownstream(plan, "car", now), car };
}
export const clearDealsTripPlanFromCar = (
  plan: DealsTripPlan,
  now = Date.now(),
) => withoutSelectionAndDownstream(plan, "car", now);
export function clearDealsTripPlan(
  plan: DealsTripPlan,
  now = Date.now(),
): DealsTripPlan {
  const rest = { ...plan };
  delete rest.flight;
  delete rest.hotel;
  delete rest.car;
  return { ...rest, opened: {}, updatedAt: now };
}
export function markDealsProviderOpened(
  plan: DealsTripPlan,
  product: DealsTripPlanProduct,
  now = Date.now(),
): DealsTripPlan {
  return {
    ...plan,
    updatedAt: now,
    opened: { ...plan.opened, [product]: now },
  };
}
export const isDealsTripPlanExpired = (plan: DealsTripPlan, now = Date.now()) =>
  plan.expiresAt <= now;
export const isDealsTripPlanProductExpired = (
  receivedAt: number,
  now = Date.now(),
) => now - receivedAt >= DEALS_TRIP_PLAN_TTL_MS;

/** Earliest plan or included-product deadline used by the guided lifecycle timer. */
export function getDealsGuidedNextExpiryAt(
  plan: DealsTripPlan,
  now: number,
): number | null {
  const included = getGuidedDealsProductOrder(plan.mode);
  const deadlines = [
    plan.expiresAt,
    ...included.flatMap((product) => {
      const selection = plan[product];
      return selection
        ? [selection.resultReceivedAt + DEALS_TRIP_PLAN_TTL_MS]
        : [];
    }),
  ].filter((deadline) => deadline > now);
  return deadlines.length ? Math.min(...deadlines) : null;
}

export type DealsNextProviderStep = {
  product: DealsTripPlanProduct | null;
  href: string | null;
  allOpened: boolean;
};

export function getNextDealsProviderStep(
  plan: DealsTripPlan,
  now = Date.now(),
): DealsNextProviderStep {
  const candidates = (["flight", "hotel", "car"] as const).filter((product) => {
    const selection = plan[product];
    return (
      selection &&
      !isDealsTripPlanProductExpired(selection.resultReceivedAt, now)
    );
  });
  const product =
    candidates.find((candidate) => !plan.opened[candidate]) ?? null;
  return {
    product,
    href: product
      ? (plan[product]!.detailsPath ??
        (product === "car"
          ? null
          : buildDealsInternalRedirectHref(plan[product]!.id, product)))
      : null,
    allOpened: candidates.length > 0 && product === null,
  };
}

export function getDealsTripPlanReadiness(
  mode: DealsPackageMode,
  plan: Pick<DealsTripPlan, "flight" | "hotel" | "car">,
) {
  const missing: DealsTripPlanProduct[] = [];
  if (mode !== "hotel-car" && !plan.flight) missing.push("flight");
  if (mode !== "flight-car" && !plan.hotel) missing.push("hotel");
  if (mode !== "hotel-flight" && !plan.car) missing.push("car");
  return {
    ready: missing.length === 0,
    missing,
    guidanceKey:
      missing.length > 1
        ? "deals.tripPlan.chooseMultiple"
        : missing[0] === "flight"
          ? "deals.tripPlan.chooseFlight"
          : missing[0] === "hotel"
            ? "deals.tripPlan.chooseStay"
            : missing[0] === "car"
              ? "deals.tripPlan.chooseCar"
              : "deals.tripPlan.continue",
  };
}

export function getDealsTripPlanEstimatedTotal(
  plan: Pick<DealsTripPlan, "flight" | "hotel" | "car">,
  displayCurrency: string,
  rates: ExchangeRates,
) {
  const components = [plan.flight, plan.hotel, plan.car].filter(
    Boolean,
  ) as Array<{ sourcePrice: number; sourceCurrency: string }>;
  const converted = components.map((item) =>
    convertCurrencyAmount(
      item.sourcePrice,
      item.sourceCurrency,
      displayCurrency,
      rates,
    ),
  );
  return converted.every((amount): amount is number => amount !== null)
    ? converted.reduce((sum, amount) => sum + amount, 0)
    : null;
}

export function buildDealsSearchFingerprint(search: DealsSearch): string {
  const includedFlight = search.mode !== "hotel-car",
    includedHotel = search.mode !== "flight-car",
    includedCar = search.mode !== "hotel-flight";
  const ordered: Array<[string, string | number | boolean]> = [
    ["mode", search.mode],
  ];
  if (includedFlight)
    ordered.push(
      ["fo", search.flightOriginCode],
      ["fd", search.flightDestinationCode],
      ["fdd", search.flightDepartureDate],
      [
        "frd",
        search.flightTripType === "round-trip" ? search.flightReturnDate : "",
      ],
      ["ft", search.flightTripType],
      ["fa", search.flightAdults],
      ["fc", search.flightChildren],
      ["fi", search.flightInfants],
      ["cab", search.flightCabinClass],
    );
  if (includedHotel)
    ordered.push(
      ["hd", search.hotelDestination.trim()],
      ["hi", search.hotelCheckIn],
      ["ho", search.hotelCheckOut],
      ["ha", search.hotelAdults],
      ["hc", search.hotelChildren],
      ["hr", search.hotelRooms],
      ["hp", search.hotelPetFriendly],
    );
  if (includedCar)
    ordered.push(
      ["cp", search.carPickupLocation.trim()],
      ["cd", search.carReturnToDifferentLocation],
      [
        "cr",
        search.carReturnToDifferentLocation
          ? search.carReturnLocation.trim()
          : "",
      ],
      ["cpd", search.carPickupDate],
      ["crd", search.carReturnDate],
      ["cpt", search.carPickupTime],
      ["crt", search.carReturnTime],
      ["ca", search.carDriverAge],
    );
  return ordered
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join("&");
}

export function validateDealsInternalPath(
  value: unknown,
  allowed: "/packages/results" | "/cars/results" = "/packages/results",
): string | null {
  if (
    typeof value !== "string" ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.startsWith("\\") ||
    value.includes("#")
  )
    return null;
  try {
    decodeURIComponent(value);
    const url = new URL(value, "https://kurioticket.invalid");
    return url.origin === "https://kurioticket.invalid" &&
      url.pathname === allowed
      ? `${url.pathname}${url.search}`
      : null;
  } catch {
    return null;
  }
}

const rentalTime = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const carLocationTargetKeys = ["pickupLocationTarget", "dropoffLocationTarget"] as const;
const carDetailsQueryKeys = new Set<string>([...carSearchUrlScalarKeys, ...carLocationTargetKeys]);

export function validateDealsCarDetailsPath(value: unknown, id: string): string | null {
  if (
    typeof value !== "string" ||
    !value.startsWith("/cars/details/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("#")
  )
    return null;
  try {
    decodeURIComponent(value);
    const url = new URL(value, "https://kurioticket.invalid");
    if (url.origin !== "https://kurioticket.invalid") return null;
    const match = /^\/cars\/details\/([^/]+)$/.exec(value.split("?", 1)[0]);
    const routeId = match ? decodeURIComponent(match[1]) : "";
    if (!routeId || routeId !== id || routeId === "." || routeId === ".." || /[\\/?#\s\p{Cc}]|%[\da-f]{2}/iu.test(routeId)) return null;
    if ([...url.searchParams.keys()].some(key => !carDetailsQueryKeys.has(key) || url.searchParams.getAll(key).length !== 1)) return null;

    const search = Object.fromEntries(carSearchUrlScalarKeys.map(key => [key, url.searchParams.get(key)?.trim() ?? ""])) as CarSearchParams;
    if (Object.values(search).some(field => !field || /\p{Cc}/u.test(field)) ||
      !isValidIsoDate(search.pickupDate) || !isValidIsoDate(search.dropoffDate) ||
      !rentalTime.test(search.pickupTime) || !rentalTime.test(search.dropoffTime) ||
      !driverAgeOptions.includes(search.driverAge) || search.dropoffDate < search.pickupDate ||
      (search.dropoffDate === search.pickupDate && search.dropoffTime <= search.pickupTime)) return null;

    const targets: Pick<LocationBoundCarSearchParams, (typeof carLocationTargetKeys)[number]> = {};
    for (const key of carLocationTargetKeys) {
      const serialized = url.searchParams.get(key);
      if (serialized === null) continue;
      const target = serialized.length <= 4096 ? parseCarLocationTarget(serialized) : undefined;
      const location = key === "pickupLocationTarget" ? search.pickupLocation : search.dropoffLocation;
      if (!target?.selectionToken || target.submittedValue !== location || target.providerBindings.length) return null;
      targets[key] = target;
    }
    return buildCarDetailsHref(id, { ...search, ...targets });
  } catch {
    return null;
  }
}

export function validateDealsProductDetailsPath(
  value: unknown,
  product: "flight" | "hotel",
  id?: string,
): string | null {
  const plural = product === "flight" ? "flights" : "hotels";
  if (
    typeof value !== "string" ||
    !value.startsWith(`/${plural}/details/`) ||
    value.startsWith("//") ||
    value.includes("\\") ||
    value.includes("#")
  )
    return null;
  try {
    decodeURIComponent(value);
    const url = new URL(value, "https://kurioticket.invalid");
    const match = new RegExp(`^/${plural}/details/([^/]+)$`).exec(url.pathname);
    const pathId = match ? decodeURIComponent(match[1]) : "";
    if (
      url.origin !== "https://kurioticket.invalid" ||
      !pathId.trim() ||
      [".", ".."].includes(pathId) ||
      (id !== undefined && pathId !== id.trim())
    )
      return null;
    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}
