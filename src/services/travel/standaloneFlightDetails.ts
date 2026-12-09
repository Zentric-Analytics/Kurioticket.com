import { createHash, randomUUID } from "node:crypto";

import type {
  FlightDetailsFareChoice,
  FlightDetailsDeal,
  FlightDetailsSuccess,
} from "@/lib/flights/flightDetailsContract";
import { rememberFlights, toFlightDetailsOffer } from "@/lib/searchCache";
import type {
  CabinClass,
  FlightSearchParams,
  NormalizedFlightResult,
  ProviderResult,
} from "@/lib/types";
import { getSearchLegs, parseFlightLegParams, projectSearchLegs } from "@/lib/flights/flightSearchJourney";
import {
  buildFlightItineraryKey,
  isFlightProviderOfferUsableAt,
} from "./flightOfferInventory";
import {
  matchesExactFlightOffer,
  refreshExactFlightOffer,
  type RefreshExactFlightOffer,
} from "./flightOfferRevalidation";
import { resolveFlightHandoff } from "./flightHandoff";
import { getDuffelFlightUpsellOffers } from "./providers/duffelProvider";
import type { HandoffSearchBinding } from "@/services/handoffSearchBinding";
import type { TravelResultGeneration } from "@/services/travelResultProvenance";
import type { ResultHandoffAuthorizationResponse } from "@/lib/resultHandoffAuthorizationWire";

const unavailableMessage =
  "This flight quote is no longer available. Please search again for current prices.";

const cabins = new Set<CabinClass>([
  "economy",
  "premium-economy",
  "business",
  "first",
]);

export function parseFlightDetailsSearch(
  params: URLSearchParams,
): FlightSearchParams | null {
  const tripType = params.get("tripType");
  const origin = params.get("origin")?.trim().toUpperCase() || "";
  const destination = params.get("destination")?.trim().toUpperCase() || "";
  const departureDate = params.get("departureDate")?.trim() || "";
  const returnDate = params.get("returnDate")?.trim() || undefined;
  const parsedLegs = tripType === "multi-city" ? parseFlightLegParams(params) : [];
  const cabinClass = params.get("cabinClass") as CabinClass | null;
  const adults = strictCount(params.get("adults"), 1);
  const children = strictCount(params.get("children"), 0);
  const infants = strictCount(params.get("infants"), 0);
  if (
    (tripType !== "one-way" && tripType !== "round-trip" && tripType !== "multi-city") ||
    !/^[A-Z0-9]{3}$/.test(origin) ||
    !/^[A-Z0-9]{3}$/.test(destination) ||
    origin === destination ||
    !isDate(departureDate) ||
    (tripType === "round-trip" && (!returnDate || !isDate(returnDate))) ||
    (tripType === "multi-city" && (parsedLegs.length < 2 || parsedLegs.some((leg, index) => !/^[A-Z0-9]{3}$/.test(leg.origin) || !/^[A-Z0-9]{3}$/.test(leg.destination) || leg.origin === leg.destination || !isDate(leg.departureDate) || (index > 0 && leg.departureDate < parsedLegs[index - 1].departureDate)))) ||
    !cabinClass ||
    !cabins.has(cabinClass) ||
    adults === null ||
    children === null ||
    infants === null ||
    adults < 1 ||
    infants > adults
  ) return null;
  return {
    ...(tripType === "multi-city" ? projectSearchLegs(tripType, parsedLegs) : { tripType, origin, destination, departureDate, ...(tripType === "round-trip" ? { returnDate } : {}) }),
    adults,
    children,
    infants,
    travelers: adults + children + infants,
    cabinClass,
    ...(params.get("currency")?.trim()
      ? { currency: params.get("currency")!.trim().toUpperCase() }
      : {}),
  };
}

/** Reconstructs only provider-refresh context from the server-owned cached offer. */
export function deriveFlightSearchFromOffer(
  offer: NormalizedFlightResult,
): FlightSearchParams | null {
  const legs = offer.legs ?? [];
  const outbound = legs[0];
  const returnLeg = legs[1];
  if (!outbound || !legs.length) return null;
  const cabin = canonical(offer.cabinClass).replace(/ /g, "-") as CabinClass;
  if (!cabins.has(cabin)) return null;
  const tripType = legs.length === 1 ? "one-way" : legs.length === 2 && returnLeg?.originAirport === outbound.destinationAirport && returnLeg.destinationAirport === outbound.originAirport ? "round-trip" : "multi-city";
  return {
    tripType,
    legs: legs.map((leg) => ({ origin: leg.originAirport.toUpperCase(), destination: leg.destinationAirport.toUpperCase(), departureDate: leg.departureTime.slice(0, 10) })),
    origin: outbound.originAirport.toUpperCase(),
    destination: outbound.destinationAirport.toUpperCase(),
    departureDate: outbound.departureTime.slice(0, 10),
    ...(tripType === "round-trip" && returnLeg ? { returnDate: returnLeg.departureTime.slice(0, 10) } : {}),
    adults: 1,
    children: 0,
    infants: 0,
    travelers: 1,
    cabinClass: cabin,
    currency: offer.currency,
  };
}

function strictCount(value: string | null, fallback: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const count = Number(value);
  return Number.isSafeInteger(count) && count <= 9 ? count : null;
}

function isDate(value: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T12:00:00Z`));
}

const canonical = (value: string) =>
  value.trim().toLowerCase().replace(/[-_\s]+/g, " ");

function itineraryIdentity(offer: NormalizedFlightResult) {
  return (offer.legs ?? []).map(buildFlightItineraryKey).join("|");
}

export function validatesSearchContext(
  offer: NormalizedFlightResult,
  search: FlightSearchParams,
  { allowDifferentCabin = false }: { allowDifferentCabin?: boolean } = {},
) {
  const legs = offer.legs ?? [];
  const requestedLegs = getSearchLegs(search);
  const expectedCount = requestedLegs.length;
  if (
    legs.length !== expectedCount ||
    (search.tripType !== "multi-city" && legs[0]?.direction !== "outbound") ||
    (search.tripType === "round-trip" && legs[1]?.direction !== "return") ||
    requestedLegs.some((requested, index) => legs[index]?.originAirport.toUpperCase() !== requested.origin.toUpperCase() || legs[index]?.destinationAirport.toUpperCase() !== requested.destination.toUpperCase() || legs[index]?.departureTime.slice(0, 10) !== requested.departureDate) ||
    !Number.isFinite(offer.price) ||
    offer.price <= 0 ||
    !/^[A-Z]{3}$/.test(offer.currency)
  ) return false;
  return allowDifferentCabin || !offer.cabinClass || canonical(offer.cabinClass) === canonical(search.cabinClass);
}

function providerBrandIdentity(offer: NormalizedFlightResult) {
  const legBrands = (offer.legs ?? []).map((leg) => leg.fareBrandName?.trim() || "");
  return legBrands.some(Boolean) ? legBrands.map((brand) => canonical(brand) || "unbranded").join("/") : canonical(offer.fareBrandName || "");
}

function materialKey(offer: NormalizedFlightResult, upsellOfferIds: ReadonlySet<string>) {
  const providerBrand = providerBrandIdentity(offer);
  if (providerBrand)
    return ["provider-brand", canonical(offer.provider), providerBrand, canonical(offer.cabinClass)].join("|");
  if (offer.providerOfferId && upsellOfferIds.has(offer.providerOfferId))
    return ["provider-upsell-cabin", canonical(offer.provider), canonical(offer.cabinClass)].join("|");
  return ["exact-offer", canonical(offer.provider), offer.providerOfferId || offer.id].join("|");
}

function kayakMaterialKey(offer: NormalizedFlightResult) {
  const materialTerms = (offer.fareTerms ?? []).map((term) => ({
    category: term.category,
    semantic: term.semantic,
    text: canonical(term.text),
    legDirection: term.legDirection,
    legIndex: term.legIndex,
  })).sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)));
  const segmentCabinDetails = (offer.legs ?? []).map((leg) =>
    leg.segments.map((segment) => segment.cabinDetails ?? []),
  );
  const conditions = [...(offer.providerDetails?.conditions ?? [])].sort((left, right) =>
    JSON.stringify(left).localeCompare(JSON.stringify(right)),
  );
  const optionalServices = [...(offer.providerDetails?.optionalServices ?? [])].sort((left, right) =>
    JSON.stringify(left).localeCompare(JSON.stringify(right)),
  );
  return JSON.stringify({
    provider: canonical(offer.provider),
    fareBrand: providerBrandIdentity(offer),
    cabinClass: canonical(offer.cabinClass),
    materialTerms,
    segmentCabinDetails,
    airlineBaggagePolicies: offer.providerDetails?.airlineBaggagePolicies,
    conditions,
    optionalServices,
  });
}

function titleCase(value: string) {
  return value
    .replace(/[-_]/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function fareTerms(offer: NormalizedFlightResult) {
  return offer.fareTerms?.length ? offer.fareTerms : [
    { category: "baggage" as const, semantic: offer.baggageInfo.toLowerCase().includes("included") ? "positive" as const : "informational" as const, text: offer.baggageInfo },
    { category: "refund" as const, semantic: /not refundable|not allowed/i.test(offer.refundInfo) ? "negative" as const : /not supplied/i.test(offer.refundInfo) ? "informational" as const : "positive" as const, text: offer.refundInfo },
  ].filter(({ text }) => text.trim());
}

function fareLabel(offer: NormalizedFlightResult) {
  const legBrands = (offer.legs ?? []).map((leg) => leg.fareBrandName?.trim()).filter(Boolean) as string[];
  const unique = [...new Set(legBrands)];
  const cabin = offer.cabinClass?.trim();
  return unique.length > 1 ? legBrands.join(" / ") : unique[0] || offer.fareBrandName?.trim() || (/not supplied/i.test(cabin) ? "Fare" : titleCase(cabin || "Fare"));
}

export function buildMaterialFareChoices(
  offers: NormalizedFlightResult[],
  { upsellOfferIds = new Set<string>(), selectedProviderOfferId, providerSuppliedTermsOnly = false, groupKayakBookingOptions = false }: { upsellOfferIds?: ReadonlySet<string>; selectedProviderOfferId?: string; providerSuppliedTermsOnly?: boolean; groupKayakBookingOptions?: boolean } = {},
): Array<{
  source: NormalizedFlightResult;
  memberOffers: NormalizedFlightResult[];
  memberProviderOfferIds: string[];
  choice: FlightDetailsFareChoice;
}> {
  const groups = new Map<string, NormalizedFlightResult[]>();
  for (const offer of offers) {
    const key = groupKayakBookingOptions ? kayakMaterialKey(offer) : materialKey(offer, upsellOfferIds);
    groups.set(key, [...(groups.get(key) ?? []), offer]);
  }
  const choices = [...groups.entries()]
    .map(([key, group]) => {
      const selectedSource = selectedProviderOfferId
        ? group.find((offer) => offer.providerOfferId === selectedProviderOfferId)
        : undefined;
      const source = selectedSource ?? group.reduce((lowest, candidate) =>
        candidate.price < lowest.price ? candidate : lowest,
      );
      const handoff = resolveFlightHandoff(source);
      const dealsByProvider = new Map<string, FlightDetailsDeal>();
      for (const offer of group) {
        const dealHandoff = resolveFlightHandoff(offer);
        if (!dealHandoff || !offer.id || !Number.isFinite(offer.price) || offer.price <= 0) continue;
        const providerName = offer.bookingProviderName?.trim() || dealHandoff.providerName;
        const providerIdentity = canonical(providerName);
        const candidate: FlightDetailsDeal = {
          key: `deal-${createHash("sha256").update(`${key}|${providerIdentity}`).digest("base64url").slice(0, 16)}`,
          offerId: offer.id,
          providerName,
          ...(offer.bookingProviderLogoUrl ? { providerLogoUrl: offer.bookingProviderLogoUrl } : {}),
          price: offer.price,
          currency: offer.currency,
          offer: toFlightDetailsOffer(offer),
        };
        const current = dealsByProvider.get(providerIdentity);
        const candidateIsSelected = offer.providerOfferId === selectedProviderOfferId;
        const currentIsSelected = group.some(({ id, providerOfferId }) =>
          id === current?.offerId && providerOfferId === selectedProviderOfferId,
        );
        if (!current || candidateIsSelected || !currentIsSelected && (candidate.price < current.price || candidate.price === current.price && candidate.offerId.localeCompare(current.offerId) < 0))
          dealsByProvider.set(providerIdentity, candidate);
      }
      const deals = [...dealsByProvider.values()].sort((left, right) =>
        left.price - right.price || left.providerName.localeCompare(right.providerName),
      );
      const choice: FlightDetailsFareChoice = {
        key: `fare-${createHash("sha256").update(key).digest("base64url").slice(0, 16)}`,
        label: fareLabel(source),
        offer: toFlightDetailsOffer(source),
        distinguishingTerms: providerSuppliedTermsOnly ? toFlightDetailsOffer(source).fareTerms ?? [] : fareTerms(source),
        selectedOffer: Boolean(selectedProviderOfferId && group.some((offer) => offer.providerOfferId === selectedProviderOfferId)),
        handoff: handoff
          ? { available: true, providerName: handoff.providerName }
          : { available: false },
        deals,
      };
      return {
        source,
        memberOffers: group,
        memberProviderOfferIds: group.flatMap(({ providerOfferId }) =>
          providerOfferId ? [providerOfferId] : [],
        ),
        choice,
      };
    })
    .sort((left, right) => left.source.price - right.source.price);
  if (choices.length > 1 && !providerSuppliedTermsOnly) {
    const comparableFacts = new Set(choices.map(({ source }) => JSON.stringify({
      cabinClass: canonical(source.cabinClass),
      terms: source.fareTerms,
      cabinDetails: source.legs?.map((leg) => leg.segments.map((segment) => segment.cabinDetails)),
      conditions: source.providerDetails?.conditions,
    })));
    if (comparableFacts.size === 1) {
      for (const { choice } of choices) choice.distinguishingTerms.push({
        category: "fare",
        semantic: "informational",
        text: "No additional comparable fare benefits were supplied by the provider.",
      });
    }
  }
  return choices;
}

export async function buildKayakSandboxFlightDetails({
  cachedSelected, cachedAlternatives, search, now = Date.now(),
}: {
  cachedSelected: NormalizedFlightResult;
  cachedAlternatives: NormalizedFlightResult[];
  search: FlightSearchParams;
  now?: number;
}): Promise<FlightDetailsSuccess | { status: "unavailable"; error: string }> {
  if (!isFlightProviderOfferUsableAt(cachedSelected, now) ||
      !validatesSearchContext(cachedSelected, search, { allowDifferentCabin: true }))
    return { status: "unavailable", error: unavailableMessage };
  const identity = itineraryIdentity(cachedSelected);
  const offers = [cachedSelected, ...cachedAlternatives.filter((offer) => offer.id !== cachedSelected.id)]
    .filter((offer) => offer.provider === "KAYAK sandbox")
    .filter((offer) => isFlightProviderOfferUsableAt(offer, now))
    .filter((offer) => validatesSearchContext(offer, search, { allowDifferentCabin: true }))
    .filter((offer) => offer.currency === cachedSelected.currency && itineraryIdentity(offer) === identity);
  const fareChoices = buildMaterialFareChoices(offers, {
    selectedProviderOfferId: cachedSelected.providerOfferId,
    providerSuppliedTermsOnly: true,
    groupKayakBookingOptions: true,
  });
  const initial = fareChoices.find(({ memberOffers }) => memberOffers.some(({ id }) => id === cachedSelected.id)) ?? fareChoices[0];
  if (!initial) return { status: "unavailable", error: unavailableMessage };
  const handoff = resolveFlightHandoff(initial.source);
  return {
    status: "available",
    flight: initial.choice.offer,
    fareChoices: fareChoices.map(({ choice, memberOffers }) => ({
      ...choice,
      selectedOffer: memberOffers.some(({ id }) => id === cachedSelected.id),
    })),
    handoff: handoff ? { available: true, providerName: handoff.providerName } : { available: false },
    revalidation: { status: "confirmed" },
    search: { tripType: search.tripType, legs: getSearchLegs(search), departureDate: search.departureDate,
      ...(search.returnDate ? { returnDate: search.returnDate } : {}), adults: search.adults, children: search.children,
      infants: search.infants, travelers: search.travelers, cabinClass: search.cabinClass },
  };
}

export function buildProviderAwareFlightDetails(input: Parameters<typeof buildStandaloneFlightDetails>[0]) {
  return input.cachedSelected.provider === "KAYAK sandbox"
    ? buildKayakSandboxFlightDetails(input)
    : buildStandaloneFlightDetails(input);
}

export async function buildStandaloneFlightDetails({
  cachedSelected,
  cachedAlternatives,
  search,
  handoffSearchBinding,
  cachedGenerations,
  savedDetailsParents,
  resultAuthorization,
  now = Date.now(),
  refresh = refreshExactFlightOffer,
  discoverUpsells = getDuffelFlightUpsellOffers,
}: {
  cachedSelected: NormalizedFlightResult;
  cachedAlternatives: NormalizedFlightResult[];
  search: FlightSearchParams;
  handoffSearchBinding?: HandoffSearchBinding;
  cachedGenerations?: ReadonlyMap<string, TravelResultGeneration>;
  savedDetailsParents?: ReadonlySet<string>;
  resultAuthorization?: {
    verifyParents: (parentIds: readonly string[]) => Promise<ReadonlySet<string>>;
    issue: (scope: string, expiresAt: number) => ResultHandoffAuthorizationResponse | Promise<ResultHandoffAuthorizationResponse>;
  };
  now?: number;
  refresh?: RefreshExactFlightOffer;
  discoverUpsells?: (providerOfferId: string, search: FlightSearchParams) => Promise<ProviderResult<NormalizedFlightResult>>;
}): Promise<FlightDetailsSuccess | { status: "unavailable"; error: string }> {
  const detailsStartedAt = performance.now();
  if (!isFlightProviderOfferUsableAt(cachedSelected, now))
    return { status: "unavailable", error: unavailableMessage };
  const selectedRefreshStartedAt = performance.now();
  const selected = await refresh({ cachedOffer: cachedSelected, search, now });
  const selectedRefreshMs = performance.now() - selectedRefreshStartedAt;
  if (!selected.offer || !matchesExactFlightOffer(cachedSelected, selected.offer) || !validatesSearchContext(selected.offer, search))
    return { status: "unavailable", error: unavailableMessage };

  const selectedOffer = selected.offer;
  const selectedIdentity = itineraryIdentity(selectedOffer);
  const compatibleAlternatives = cachedAlternatives
    .filter((offer) => offer.id !== cachedSelected.id)
    .filter((offer) => providerBrandIdentity(offer))
    .slice(0, 4);
  const secondaryDiscoveryStartedAt = performance.now();
  let upsellDiscoveryMs = 0;
  let alternativeRefreshMs = 0;
  const upsellStartedAt = performance.now();
  const upsellPromise = (selectedOffer.providerOfferId
    ? discoverUpsells(selectedOffer.providerOfferId, search)
    : Promise.resolve(null)
  ).finally(() => { upsellDiscoveryMs = performance.now() - upsellStartedAt; });
  const alternativeStartedAt = performance.now();
  const alternativeRefreshPromise = Promise.all(
    compatibleAlternatives.map((cachedOffer) => refresh({ cachedOffer, search, now })),
  ).finally(() => { alternativeRefreshMs = performance.now() - alternativeStartedAt; });
  const [upsellResponse, alternativeResults] = await Promise.all([
    upsellPromise,
    alternativeRefreshPromise,
  ]);
  const secondaryDiscoveryMs = performance.now() - secondaryDiscoveryStartedAt;
  const upsells = (upsellResponse?.status === "success" ? upsellResponse.results : []).filter((offer) =>
    offer.provider.trim().toLowerCase() === selectedOffer.provider.trim().toLowerCase() &&
    validatesSearchContext(offer, search, { allowDifferentCabin: true }) &&
    offer.currency === selectedOffer.currency &&
    Boolean(offer.providerExpiresAt && offer.providerExpiresAt > now) &&
    Boolean(offer.providerOfferId) &&
    itineraryIdentity(offer) === selectedIdentity,
  );
  const refreshedAlternatives = alternativeResults.flatMap(({ offer }, index) => {
    const cached = compatibleAlternatives[index];
    return offer && matchesExactFlightOffer(cached, offer) && validatesSearchContext(offer, search)
      && offer.currency === selectedOffer.currency && itineraryIdentity(offer) === selectedIdentity
      ? [{ offer, parentId: cached.id }]
      : [];
  });
  const cachedFareOffers = [
    selectedOffer,
    ...refreshedAlternatives.map(({ offer }) => offer).filter((offer) => providerBrandIdentity(offer)),
  ];
  const upsellOfferIds = new Set(upsells.flatMap(({ providerOfferId }) => providerOfferId ? [providerOfferId] : []));
  const fareChoices = buildMaterialFareChoices(
    [selectedOffer, ...upsells, ...cachedFareOffers.slice(1)],
    { upsellOfferIds, selectedProviderOfferId: selectedOffer.providerOfferId },
  );
  const initial =
    fareChoices.find(({ choice }) => choice.selectedOffer) ??
    fareChoices[0];
  if (!initial) return { status: "unavailable", error: unavailableMessage };
  const replacements = [
    ...[selectedOffer, ...upsells].map((offer) => ({ offer, parentId: cachedSelected.id })),
    ...refreshedAlternatives,
  ];
  const refreshParents = new Map<string, NonNullable<TravelResultGeneration["refreshedFrom"]>>();
  for (const { offer, parentId } of replacements) {
    const parent = cachedGenerations?.get(parentId);
    if (parent) refreshParents.set(offer.id, { resultId: parentId, generationId: parent.id });
  }
  const eligibleParents = [cachedSelected.id, ...refreshedAlternatives.map(({ parentId }) => parentId)];
  const authorizedParents = await resultAuthorization?.verifyParents(eligibleParents);
  const authorizedResultIds = new Set<string>();
  if (authorizedParents?.has(cachedSelected.id)) {
    for (const { choice } of fareChoices) {
      for (const resultId of [choice.offer.id, ...choice.deals.map(({ offerId }) => offerId)]) {
        const parent = refreshParents.get(resultId);
        if (parent && authorizedParents.has(parent.resultId)) authorizedResultIds.add(resultId);
      }
    }
  }
  const authorization = authorizedResultIds.size ? { scope: randomUUID(), resultIds: authorizedResultIds } : undefined;
  // A returned fare can descend from original search results independently
  // of whether the operational handoff protocol is issuing grants.
  const savedDetailsResultIds = new Set<string>();
  if (handoffSearchBinding?.userId && savedDetailsParents?.has(cachedSelected.id)) {
    for (const { choice } of fareChoices) {
      for (const resultId of [choice.offer.id, ...choice.deals.map(({ offerId }) => offerId)]) {
        const parent = refreshParents.get(resultId);
        if (parent && savedDetailsParents.has(parent.resultId)) savedDetailsResultIds.add(resultId);
      }
    }
  }
  const publication = await rememberFlights(replacements.map(({ offer }) => offer), now, search,
    handoffSearchBinding?.requestId, handoffSearchBinding, { parents: refreshParents, authorization, savedDetailsResultIds });
  if (handoffSearchBinding && !publication.persisted) return { status: "unavailable", error: unavailableMessage };
  const grant = authorization && publication.handoffAuthorizationExpiresAt
    ? await resultAuthorization?.issue(authorization.scope, publication.handoffAuthorizationExpiresAt) : undefined;
  console.info("[flight-details:fare-discovery]", {
    selectedRefreshMs: Math.round(selectedRefreshMs),
    upsellDiscoveryMs: Math.round(upsellDiscoveryMs),
    alternativeRefreshMs: Math.round(alternativeRefreshMs),
    secondaryDiscoveryMs: Math.round(secondaryDiscoveryMs),
    totalDetailsMs: Math.round(performance.now() - detailsStartedAt),
    upsellResultCount: upsells.length,
    compatibleAlternativeCount: compatibleAlternatives.length,
    upsellAttempted: Boolean(selectedOffer.providerOfferId),
    providerStatusCategory: upsellResponse?.errorCategory ?? upsellResponse?.status ?? "not_attempted",
    providerLatencyMs: upsellResponse?.latencyMs ?? 0,
    returnedUpsellCount: upsellResponse?.status === "success" ? upsellResponse.results.length : 0,
    normalizedUpsellCount: upsellResponse?.status === "success" ? upsellResponse.results.length : 0,
    sameItineraryEligibleCount: upsells.length,
    finalFareChoiceCount: fareChoices.length,
    missingFareBrandCount: [selectedOffer, ...upsells].filter((offer) => !providerBrandIdentity(offer)).length,
    missingBaggageCount: [selectedOffer, ...upsells].filter((offer) => /not supplied/i.test(offer.baggageInfo)).length,
    missingConditionsCount: [selectedOffer, ...upsells].filter((offer) => /not supplied/i.test(offer.refundInfo)).length,
    carrierNamesPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.marketingCarrier?.name))).length,
    operatingCarrierPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.operatingCarrier?.name))).length,
    airportDetailsPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.originDetails?.name || segment.destinationDetails?.name))).length,
    terminalDataPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.originDetails?.terminal || segment.destinationDetails?.terminal))).length,
    aircraftDataPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.aircraft))).length,
    technicalStopsPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.technicalStops?.length))).length,
    cabinAmenitiesPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.legs?.some((leg) => leg.segments.some((segment) => segment.cabinDetails?.some((cabin) => cabin.amenities)))).length,
    priceBreakdownPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.providerDetails?.price?.baseAmount !== undefined || offer.providerDetails?.price?.taxAmount !== undefined).length,
    emissionsPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.providerDetails?.totalEmissionsKg !== undefined).length,
    optionalServicesPresentCount: [selectedOffer, ...upsells].filter((offer) => offer.providerDetails?.optionalServices?.length).length,
  });
  const handoff = resolveFlightHandoff(initial.source);
  return {
    status: "available",
    flight: initial.choice.offer,
    fareChoices: fareChoices.map(({ choice }) => choice),
    ...(grant?.resultHandoffAuthorization && publication.handoffAuthorizationResultIds
      ? { ...grant, resultHandoffAuthorizationResultIds: publication.handoffAuthorizationResultIds }
      : {}),
    handoff: handoff
      ? { available: true, providerName: handoff.providerName }
      : { available: false },
    revalidation: { status: selected.status === "changed" ? "changed" : "confirmed" },
    search: {
      tripType: search.tripType,
      legs: getSearchLegs(search),
      departureDate: search.departureDate,
      ...(search.returnDate ? { returnDate: search.returnDate } : {}),
      adults: search.adults,
      children: search.children,
      infants: search.infants,
      travelers: search.travelers,
      cabinClass: search.cabinClass,
    },
  };
}
