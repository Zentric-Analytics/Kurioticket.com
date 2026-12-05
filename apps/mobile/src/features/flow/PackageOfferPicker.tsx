import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import * as WebBrowser from "expo-web-browser";
import { hasDisplayOnlyInventory, isSandboxInventory } from "../../../../../src/shared/presentation/sandboxInventory";
import { travelApi, type PackageComponent } from "../../api/travelApi";
import { formatMarketCurrency } from "../currency/displayCurrency";
import { useMobileLocalization } from "../../localization/MobileLocalizationProvider";
import { mobileLocales } from "../../localization/mobileLocalizationCatalog";
import { primaryValidCarOffer, validHttpsBookingUrl } from "../search/carDetailState";
import { providerLocalFlightDate } from "../search/flightArrivalDayOffset";
import { clock } from "../search/SearchUi";
import { journeyEvents } from "../privacy/journeyEvents";
import { useFlowTheme } from "./flowStyles";

export type PackageProduct = "flight" | "hotel" | "car";
type Result = PackageComponent["results"][number];
const productLabels: Record<PackageProduct, string> = { flight: "Flight", hotel: "Hotel", car: "Car" };
export const packageOfferPageSize = 12;

function describeOffer(product: PackageProduct, result: Result) {
  if (product === "flight" && "airlineName" in result) {
    return { title: result.airlineName, detail: `${result.originAirport} → ${result.destinationAirport} · ${result.duration}`, price: result.price, currency: result.currency };
  }
  if (product === "hotel" && "name" in result && "totalPrice" in result) {
    return { title: result.name, detail: result.location, price: result.totalPrice, currency: result.currency };
  }
  if (product === "car" && "offers" in result) {
    const offer = primaryValidCarOffer(result.offers);
    if (offer) return { title: result.modelName, detail: `${offer.rentalCompanyName} · ${result.pickupLocation}`, price: offer.totalPrice, currency: offer.currency };
  }
  return null;
}

export function packageOfferChoices(product: PackageProduct, component?: PackageComponent) {
  return (component?.results ?? []).flatMap(result => {
    const offer = describeOffer(product, result);
    return offer && typeof offer.price === "number" && Number.isFinite(offer.price) && offer.price > 0 && offer.currency
      ? [{ result, offer }]
      : [];
  });
}

type Stage = { component?: PackageComponent; error?: boolean };
type Selection = { result: Result; requestId: string; stagingHandoff: boolean };

function hasStagingHandoff(product: PackageProduct, result: Result, component: PackageComponent) {
  if (!isSandboxInventory(result) || hasDisplayOnlyInventory(result) || !Array.isArray(component.nativeStagingHandoffs)) return false;
  const rateId = product === "car" && "offers" in result ? primaryValidCarOffer(result.offers)?.id : undefined;
  return (product !== "car" || Boolean(rateId)) && component.nativeStagingHandoffs.some(admission =>
    admission?.resultId === result.id && admission.rateId === rateId);
}

export function PackageOfferPicker({ products, loadStage }: {
  products: PackageProduct[];
  loadStage: (product: PackageProduct, signal: AbortSignal, retry: boolean) => Promise<PackageComponent | undefined>;
}) {
  const ft = useFlowTheme();
  const { locale } = useMobileLocalization();
  const intlLocale = mobileLocales.find(item => item.code === locale)?.intl ?? "en-US";
  const [product, setProduct] = useState(products[0]);
  const [limit, setLimit] = useState(packageOfferPageSize);
  const [selections, setSelections] = useState<Partial<Record<PackageProduct, Selection>>>({});
  const [review, setReview] = useState(false);
  const [stages, setStages] = useState<Partial<Record<PackageProduct, Stage>>>({});
  const [retry, setRetry] = useState<PackageProduct>();
  const [opening, setOpening] = useState<PackageProduct>();
  const [handoffError, setHandoffError] = useState("");
  const handoffInProgress = useRef(false);
  const stage = stages[product];
  const component = stage?.component;

  useEffect(() => {
    if (stage && retry !== product) return;
    const controller = new AbortController();
    void loadStage(product, controller.signal, retry === product).then(component => {
      if (controller.signal.aborted) return;
      setStages(current => ({ ...current, [product]: { component } }));
      setRetry(current => current === product ? undefined : current);
    }).catch(() => {
      if (controller.signal.aborted) return;
      setStages(current => ({ ...current, [product]: { error: true } }));
      setRetry(current => current === product ? undefined : current);
    });
    return () => controller.abort();
  }, [loadStage, product, retry, stage]);

  const results = packageOfferChoices(product, component);
  const unsupported = component?.warningCategory === "unsupported_search";
  const unavailable = stage?.error || !component || component.status === "unavailable";
  const loading = !stage || retry === product;
  const emptyMessage = unsupported
    ? `The available providers cannot search these ${product} options. Modify your package search to try different options.`
    : unavailable
      ? `We couldn't load ${product} offers. Try searching again.`
      : `No ${product} offers were found for this search.`;
  const showProduct = (next: PackageProduct) => {
    setHandoffError("");
    setProduct(next);
    setLimit(packageOfferPageSize);
    setReview(false);
  };
  const refreshOffers = (item: PackageProduct) => {
    setSelections(current => ({ ...current, [item]: undefined }));
    showProduct(item);
    setRetry(item);
  };

  const renderOffer = (currentProduct: PackageProduct, result: Result, selectable: boolean) => {
    const offer = describeOffer(currentProduct, result);
    if (!offer || !Number.isFinite(offer.price) || !offer.price || !offer.currency) return null;
    const price = formatMarketCurrency(offer.price, offer.currency);
    const selected = selections[currentProduct]?.result.id === result.id;
    const itinerary = "airlineName" in result ? (result.legs?.length ? result.legs : [{ ...result, direction: "outbound" }]).map((leg, index) => {
      const label = leg.direction === "outbound" ? "Outbound" : leg.direction === "return" ? "Return" : `Flight ${index + 1}`;
      const departure = [providerLocalFlightDate(leg.departureTime, intlLocale), clock(leg.departureTime)].filter(Boolean).join(" ");
      const arrival = [providerLocalFlightDate(leg.arrivalTime, intlLocale), clock(leg.arrivalTime)].filter(Boolean).join(" ");
      const stops = leg.stops === 0 ? "Non-stop" : `${leg.stops} ${leg.stops === 1 ? "stop" : "stops"}`;
      return `${label}: ${leg.originAirport} ${departure} → ${leg.destinationAirport} ${arrival} · ${stops}`;
    }) : [];
    const content = <>
      <Text style={ft.styles.value}>{offer.title}</Text>
      <Text style={ft.styles.meta}>{offer.detail}</Text>
      {itinerary.map(line => <Text key={line} style={ft.styles.meta}>{line}</Text>)}
      <Text style={ft.styles.value}>{price}</Text>
    </>;
    if (!selectable) return <View key={result.id} style={[ft.styles.card, styles.card]}>{content}</View>;
    return <Pressable
      key={result.id}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={[`Select ${offer.title}`, offer.detail, ...itinerary, price].join(", ")}
      onPress={() => {
        if (!component) return;
        const carOffer = "offers" in result ? primaryValidCarOffer(result.offers) : undefined;
        journeyEvents.offerSelected(component.requestId, carOffer?.id ?? result.id,
          carOffer?.bookingProviderName ?? ("provider" in result ? result.provider : undefined), "/package-results");
        setSelections(current => ({ ...current, [currentProduct]: { result, requestId: component.requestId,
          stagingHandoff: hasStagingHandoff(currentProduct, result, component) } }));
        const next = products.find(item => item !== currentProduct && !selections[item]);
        if (next) showProduct(next);
      }}
      style={[ft.styles.card, styles.card, selected && { borderColor: ft.colors.blue, borderWidth: 2 }]}
    >
      {content}
      <Text style={ft.styles.meta}>{selected ? "Selected" : "Select offer"}</Text>
    </Pressable>;
  };

  const continueWithProvider = async (item: PackageProduct, selection: Selection) => {
    if (handoffInProgress.current) return;
    handoffInProgress.current = true;
    setOpening(item);
    setHandoffError("");
    try {
      const { result, requestId, stagingHandoff } = selection;
      const options = { sourcePage: "native_package_review", operationalRequestId: requestId, handoff: journeyEvents.prepareHandoff(requestId),
        ...(stagingHandoff ? { nativePackageStaging: true } : {}) };
      let url: string | undefined;
      if (item === "car" && "offers" in result) {
        const offer = primaryValidCarOffer(result.offers);
        if (stagingHandoff && offer) {
          const accepted = await travelApi.recordCarHandoff(result.id, offer.id, options);
          if (accepted?.accepted) url = accepted.url;
        } else if (validHttpsBookingUrl(offer?.bookingUrl)) {
          url = offer.bookingUrl;
          void travelApi.recordCarHandoff(result.id, offer.id, options).catch(() => undefined);
        }
      } else if (item === "flight" || item === "hotel") {
        const redirect = item === "flight" ? travelApi.flightRedirect : travelApi.hotelRedirect;
        url = (await redirect(result.id, options)).url;
      }
      if (!validHttpsBookingUrl(url)) throw new Error("This offer has no available provider link. Choose another offer.");
      const browser = await WebBrowser.openBrowserAsync(url, { dismissButtonStyle: "close" });
      if (Platform.OS === "android" && browser.type !== "opened") throw new Error("The provider link couldn't open. Try again.");
    } catch (error) {
      setHandoffError(error instanceof Error ? error.message : "The provider link couldn't open. Try again.");
    } finally {
      setOpening(undefined);
      handoffInProgress.current = false;
    }
  };

  if (review) return <View style={styles.group}>
    <Text accessibilityRole="header" style={ft.styles.sectionTitle}>Review your package</Text>
    {products.map(item => {
      const selected = selections[item];
      if (!selected) return null;
      const { result } = selected;
      const hasProviderAction = item === "flight" ? "airlineName" in result && result.providerHandoffAvailable === true
        : item === "hotel" ? "partnerRedirectUrl" in result && (validHttpsBookingUrl(result.bookingUrl) || validHttpsBookingUrl(result.partnerRedirectUrl))
        : "offers" in result && result.inventorySource === "metasearch" && validHttpsBookingUrl(primaryValidCarOffer(result.offers)?.bookingUrl);
      const canContinue = selected.stagingHandoff || (hasProviderAction && !isSandboxInventory(result));
      return <View key={item} style={styles.group}>
        <Text style={ft.styles.value}>{productLabels[item]}</Text>
        {renderOffer(item, result, false)}
        {canContinue ? <Pressable accessibilityRole="button" disabled={Boolean(opening)} onPress={() => void continueWithProvider(item, selected)}>
          <Text style={ft.styles.value}>{opening === item ? "Opening provider…" : `Continue with this ${item}`}</Text>
        </Pressable> : <Text style={ft.styles.meta}>This offer is available for planning.</Text>}
        <View style={styles.tabs}>
          <Pressable accessibilityRole="button" onPress={() => showProduct(item)}>
            <Text style={ft.styles.value}>Change {productLabels[item].toLowerCase()}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => refreshOffers(item)}>
            <Text style={ft.styles.value}>Refresh {productLabels[item].toLowerCase()} offers</Text>
          </Pressable>
        </View>
      </View>;
    })}
    {handoffError ? <Text accessibilityRole="alert" style={ft.styles.meta}>{handoffError}</Text> : null}
    <Text style={ft.styles.meta}>Each offer has its own price and provider.</Text>
  </View>;

  return <View style={styles.group}>
    <View style={styles.tabs}>
      {products.map(item => <Pressable
        key={item}
        accessibilityRole="tab"
        accessibilityState={{ selected: product === item }}
        onPress={() => showProduct(item)}
        style={[ft.styles.card, styles.card, product === item && { borderColor: ft.colors.blue, borderWidth: 2 }]}
      ><Text style={ft.styles.value}>{productLabels[item]}{selections[item] ? " ✓" : ""}</Text></Pressable>)}
    </View>
    <Text accessibilityRole="header" style={ft.styles.sectionTitle}>{productLabels[product]} options</Text>
    {loading ? <ActivityIndicator accessibilityLabel={`Searching ${product} offers`} /> : results.length ? results.slice(0, limit).map(({ result }) => renderOffer(product, result, true))
      : <Text style={ft.styles.meta}>{emptyMessage}</Text>}
    {!loading && results.length > limit ? <Pressable accessibilityRole="button" onPress={() => setLimit(current => current + packageOfferPageSize)}>
      <Text style={ft.styles.value}>Show more {productLabels[product].toLowerCase()} options</Text>
    </Pressable> : null}
    {!loading && (unavailable || component?.status === "empty") && !unsupported ? <Pressable accessibilityRole="button" onPress={() => setRetry(product)}><Text style={ft.styles.value}>Retry search</Text></Pressable> : null}
    {products.every(item => selections[item]) ? <Pressable accessibilityRole="button" onPress={() => setReview(true)} style={[ft.styles.card, styles.card]}>
      <Text style={ft.styles.value}>Review package</Text>
    </Pressable> : null}
  </View>;
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  tabs: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  card: { padding: 12, gap: 4, minHeight: 48 },
});
