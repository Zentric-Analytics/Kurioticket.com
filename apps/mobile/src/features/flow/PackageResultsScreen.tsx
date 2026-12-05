import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { randomUUID } from "expo-crypto";
import { travelApi, type PackageSearchResponse } from "../../api/travelApi";
import { includedProducts, packageApiPayload, packageRouteParams, readPackageRouteParams, validatePackageSearch, type PackageSearch } from "./packageSearchModel";
import { buildRecentSearch, recordRecentSearchBestEffort } from "../recent/recentSearch";
import { packageOfferChoices, packageOfferPageSize, PackageOfferPicker, type PackageProduct } from "./PackageOfferPicker";
import { ScreenHeader } from "./FlowPrimitives";
import { useFlowTheme } from "./flowStyles";
import { useMobileLocalization } from "../../localization/MobileLocalizationProvider";
import { formatMobileDateOnly } from "../../localization/mobileLocalizationCatalog";
import { travelAccountMessage } from "../../localization/travelAccountMessages";
import { journeyEvents } from "../privacy/journeyEvents";
import { journeyResponseContext } from "../privacy/journeyResponseContext";
import { useNativeResultsPage } from "../privacy/useNativePageViews";

const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] : value;
export function PackageResultsScreen() {
  const ft = useFlowTheme();
  const { locale } = useMobileLocalization();
  const recordNativeResultsPage = useNativeResultsPage();
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const search = useMemo(() => readPackageRouteParams(params), [JSON.stringify(params)]);
  const [presentation, setPresentation] = useState<{ search: PackageSearch; response: PackageSearchResponse }>();
  const response = presentation?.search === search ? presentation.response : undefined;
  const fallbackSubmissionId = useRef<string>(null);
  const submissionId = one(params.submissionId) ?? (fallbackSubmissionId.current ??= randomUUID());
  const [savedMessage, setSavedMessage] = useState("");
  const included = includedProducts(search.mode);
  const visibleProducts = (["flight", "hotel", "car"] as const).filter(product => included[product]);
  const firstProduct = visibleProducts[0];
  const displayedCount = Math.min(packageOfferPageSize, packageOfferChoices(firstProduct, response?.components[firstProduct]).length);
  const valid = validatePackageSearch(search);
  useEffect(() => {
    if (!valid) router.replace({ pathname: "/packages", params: { destination: search.destination } });
  }, [valid, search.destination]);
  const loadStage = useCallback(async (stage: PackageProduct, signal: AbortSignal, retry: boolean) => {
    const value = await travelApi.searchPackages({ ...packageApiPayload(search), journey: "staged", stage }, {
      requestId: submissionId, signal, retry, sandboxDisplay: true,
    });
    if (!signal.aborted) {
      const consentContext = journeyResponseContext(value);
      journeyEvents.rememberSearch(value.requestId, consentContext);
      journeyEvents.rememberSearch(value.components[stage]?.requestId, consentContext);
      if (stage === firstProduct) {
        setPresentation({ search, response: value });
        void recordRecentSearchBestEffort(buildRecentSearch("package", search));
      }
    }
    return value.components[stage];
  }, [search, submissionId, firstProduct]);
  useFocusEffect(useCallback(() => {
    const recordDisplayedResults = () => {
      if (AppState.currentState !== "active" || !response?.requestId) return;
      recordNativeResultsPage("package", response.requestId);
      journeyEvents.resultsViewed(response.requestId, "/package-results", displayedCount);
    };
    recordDisplayedResults();
    const subscription = AppState.addEventListener("change", state => { if (state === "active") recordDisplayedResults(); });
    return () => subscription.remove();
  }, [displayedCount, recordNativeResultsPage, response?.requestId]));
  const saveSearch = async () => {
    setSavedMessage("");
    try {
      await travelApi.createSavedItem({ type: "search", searchType: "package", label: `Package to ${search.destination}`, destination: search.destination, checkIn: search.startDate, checkOut: search.endDate, query: packageRouteParams(search) });
      setSavedMessage(travelAccountMessage(locale, "packageSaved"));
    } catch (reason) {
      setSavedMessage(reason instanceof Error ? reason.message : travelAccountMessage(locale, "packageSaveError"));
    }
  };
  return <SafeAreaView style={ft.styles.safe}><ScreenHeader title="Package results" back /><ScrollView contentContainerStyle={styles.content}>
    <Text style={ft.styles.meta}>{search.origin ? `${search.origin} → ` : ""}{search.destination} · {formatMobileDateOnly(search.startDate, locale)} — {formatMobileDateOnly(search.endDate, locale)}</Text>
    {valid ? <PackageOfferPicker key={JSON.stringify([submissionId, search])} products={visibleProducts} loadStage={loadStage} /> : null}
    <Pressable accessibilityRole="button" onPress={() => void saveSearch()} style={[styles.button, { borderColor: ft.colors.blue, borderWidth: 1 }]}><Text style={[styles.buttonText, { color: ft.colors.blue }]}>{travelAccountMessage(locale, "savePackageSearch")}</Text></Pressable>
    {savedMessage ? <Text accessibilityRole="alert" style={ft.styles.meta}>{savedMessage}</Text> : null}
    <Pressable accessibilityRole="button" onPress={() => router.back()} style={[styles.button, { backgroundColor: ft.colors.blue }]}><Text style={styles.buttonText}>Modify package search</Text></Pressable>
  </ScrollView></SafeAreaView>;
}
const styles = StyleSheet.create({ content: { padding: 16, gap: 14 }, card: { padding: 16, gap: 6 }, button: { minHeight: 48, borderRadius: 12, alignItems: "center", justifyContent: "center" }, buttonText: { color: "white", fontWeight: "800" } });
