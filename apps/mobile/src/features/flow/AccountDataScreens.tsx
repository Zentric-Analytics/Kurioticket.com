import { useAccountRefresh } from "../../storage/useAccountRefresh";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { router } from "expo-router";
import { travelApi, TravelApiError, type MobilePriceAlert } from "../../api/travelApi";
import { readSession } from "../../storage/sessionStorage";
import { FlowIcon } from "./FlowIcon";
import { flowColors, flowStyles } from "./flowStyles";
import { useFeatureAvailability } from "../availability/FeatureAvailability";
import { formatLastChecked, formatPriceAlertAmount, priceAlertTripSummary, priceDifferencePresentation, statusLabel } from "./priceAlertPresentation";
import { signInHref } from "../auth/signInIntent";
import { useAppTheme } from "../../theme/AppTheme";
import { PriceAlertIllustration } from "./PriceAlertIllustration";
import { PageContentState } from "../../components/PageContentState";

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return <SafeAreaView style={flowStyles.safe} edges={["top"]}><View style={styles.header}><Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} style={flowStyles.iconButton}><FlowIcon name="back" /></Pressable><Text accessibilityRole="header" style={flowStyles.title}>{title}</Text></View>{children}</SafeAreaView>;
}
export function PriceAlertsScreen() {
  const { theme } = useAppTheme();
  const { height: windowHeight, width: windowWidth } = useWindowDimensions();
  const { availability } = useFeatureAvailability();
  const [alerts, setAlerts] = useState<MobilePriceAlert[]>([]); const [loading, setLoading] = useState(true); const [error, setError] = useState(""); const [pending, setPending] = useState<Record<string, boolean>>({});
  const ownerVersion = useRef(0); const revision = useRef(0); const mounted = useRef(true);
  useEffect(() => () => { mounted.current = false; }, []);
  const load = useCallback(async () => { const started = ++revision.current; setLoading((value) => alerts.length ? value : true); setError(""); try { const incoming = (await travelApi.priceAlerts()).alerts; if (mounted.current && started === revision.current) setAlerts([...new Map(incoming.map((alert) => [alert.id, alert])).values()]); } catch (e) { if (e instanceof TravelApiError && e.status === 401 || !await readSession().catch(() => null)) { router.replace(signInHref("/price-alerts")); return; } if (mounted.current) setError(e instanceof TravelApiError ? e.message : "Unable to load alerts."); } finally { if (mounted.current) setLoading(false); } }, [alerts.length]);
  useAccountRefresh(load, () => { ownerVersion.current++; revision.current++; setAlerts([]); setPending({}); setError(""); });
  const mutateStatus = async (alert: MobilePriceAlert, status: "ACTIVE" | "PAUSED") => {
    const mutationOwner = ownerVersion.current;
    if (pending[alert.id]) return; setError(""); revision.current += 1; setPending((value) => ({ ...value, [alert.id]: true })); setAlerts((value) => value.map((item) => item.id === alert.id ? { ...item, status } : item));
    try { const updated = (await travelApi.updatePriceAlertStatus(alert.id, status)).alert; if (mounted.current && mutationOwner === ownerVersion.current) setAlerts((value) => value.map((item) => item.id === alert.id ? updated : item)); }
    catch (e) { if (mounted.current && mutationOwner === ownerVersion.current) { setAlerts((value) => value.map((item) => item.id === alert.id ? alert : item)); setError(e instanceof TravelApiError ? e.message : "Unable to update alert."); } }
    finally { if (mounted.current && mutationOwner === ownerVersion.current) setPending((value) => ({ ...value, [alert.id]: false })); }
  };
  const deleteAlert = async (alert: MobilePriceAlert) => {
    const mutationOwner = ownerVersion.current;
    if (pending[alert.id]) return; setError(""); revision.current += 1; setPending((value) => ({ ...value, [alert.id]: true })); setAlerts((value) => value.filter(({ id }) => id !== alert.id));
    try { await travelApi.deletePriceAlert(alert.id); }
    catch (e) { if (mounted.current && mutationOwner === ownerVersion.current) { setAlerts((value) => value.some(({ id }) => id === alert.id) ? value : [alert, ...value]); setError(e instanceof TravelApiError ? e.message : "Unable to delete alert."); } }
    finally { if (mounted.current && mutationOwner === ownerVersion.current) setPending((value) => ({ ...value, [alert.id]: false })); }
  };
  const confirmDelete = (alert: MobilePriceAlert) => {
    const owner = ownerVersion.current;
    Alert.alert("Delete price alert?", `You will stop tracking ${routeLabel(alert)} for this alert.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => { if (mounted.current && owner === ownerVersion.current) void deleteAlert(alert); } },
    ]);
  };
  const initialError = Boolean(error && !alerts.length);
  return <Shell title="Price alerts">{!availability.priceAlerts && alerts.length ? <View style={styles.feedback}><Text accessibilityRole="alert" style={styles.error}>New and reactivated price alerts are temporarily unavailable. Existing alerts remain available to pause or delete.</Text></View> : null}{loading && !alerts.length ? <PageContentState state="loading" pageName="price alerts" /> : null}{initialError ? <PageContentState state="error" pageName="price alerts" onRetry={() => void load()} /> : error ? <View style={styles.feedback}><Text accessibilityRole="alert" style={styles.error}>{error}</Text><Pressable accessibilityRole="button" onPress={() => void load()}><Text style={styles.link}>Try again</Text></Pressable></View> : null}{(!loading || alerts.length) && !initialError ? <ScrollView refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { void load(); }} />} style={!alerts.length ? { backgroundColor: theme.background } : undefined} contentContainerStyle={alerts.length ? flowStyles.scroll : styles.emptyContent}>{alerts.length ? alerts.map((alert) => {
  const route = routeLabel(alert);
  const trip = priceAlertTripSummary(alert);
  const target = formatPriceAlertAmount(alert.currency, alert.targetPrice);
  const lastSeen = formatPriceAlertAmount(alert.currency, alert.lastSeenPrice);
  const difference = priceDifferencePresentation(alert.currency, alert.targetPrice, alert.lastSeenPrice);
  const lastChecked = formatLastChecked(alert.lastCheckedAt);
  const status = statusLabel(alert.status);
  return <View key={alert.id} style={[styles.card, flowStyles.shadow, { backgroundColor: theme.surface, borderColor: theme.border }]}>
    <View style={styles.cardTopRow}>
      <View style={[styles.alertIconTile, { backgroundColor: theme.priceAlertSurface, borderColor: theme.priceAlertBorder }]}><FlowIcon name={alert.type === "FLIGHT" ? "flight" : alert.type === "CAR" ? "car" : "hotel"} size={21} color={theme.priceAlertAccent} /></View>
      <View style={styles.alertHeading}>
        <Text numberOfLines={1} style={[styles.alertRoute, { color: theme.text }]}>{route}</Text>
        {trip.primary ? <Text style={[styles.alertMeta, { color: theme.muted }]}>{trip.primary}</Text> : null}
        {trip.secondary ? <Text style={[styles.alertMeta, { color: theme.muted }]}>{trip.secondary}</Text> : null}
      </View>
      <View testID={`price-alert-status-${alert.id}`} accessibilityLabel={`Status: ${status}`} style={[styles.statusPill, { backgroundColor: theme.priceAlertSurface, borderColor: theme.priceAlertBorder }]}><Text style={[styles.statusText, { color: theme.priceAlertAccent }]}>{status}</Text></View>
    </View>
    {target ? <View style={styles.targetBlock}><Text style={[styles.targetLabel, { color: theme.muted }]}>Target price</Text><Text style={[styles.targetValue, { color: theme.text }]}>{target}</Text></View> : null}
    {lastSeen ? <Text style={[styles.monitoringText, { color: theme.textSecondary }]}>Last seen {lastSeen}{difference ? ` · ${difference}` : ""}</Text> : null}
    {lastChecked ? <Text style={[styles.checkedText, { color: theme.muted }]}>Last checked {lastChecked}</Text> : null}
    <View style={[styles.actions, { borderTopColor: theme.border }]}>
      <View>{alert.status === "ACTIVE" ? <Pressable accessibilityRole="button" accessibilityLabel={`Pause alert for ${route}`} disabled={pending[alert.id]} onPress={() => void mutateStatus(alert, "PAUSED")} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={[styles.actionText, { color: theme.priceAlertAccent }]}>Pause alert</Text></Pressable> : null}{alert.status === "PAUSED" && availability.priceAlerts ? <Pressable accessibilityRole="button" accessibilityLabel={`Reactivate alert for ${route}`} disabled={pending[alert.id]} onPress={() => void mutateStatus(alert, "ACTIVE")} style={({ pressed }) => [styles.action, pressed && styles.pressed]}><Text style={[styles.actionText, { color: theme.priceAlertAccent }]}>Reactivate</Text></Pressable> : null}</View>
      <Pressable accessibilityRole="button" accessibilityLabel={`Delete alert for ${route}`} disabled={pending[alert.id]} onPress={() => confirmDelete(alert)} style={({ pressed }) => [styles.delete, pressed && styles.pressed]}><Text style={styles.deleteText}>Delete</Text></Pressable>
    </View>
  </View>;
}) : <><View style={styles.emptyTopSpacer} /><View testID="price-alert-illustration" style={[styles.illustration, { width: Math.min(220, windowWidth - 72), height: Math.min(198, (windowWidth - 72) * .9) }]}><PriceAlertIllustration border={theme.border} surface={theme.surface} muted={theme.muted} /></View><View style={[styles.illustrationGap, windowHeight < 760 && styles.illustrationGapShort]} /><Text style={[styles.emptyTitle, { color: theme.text }]}>{availability.priceAlerts ? "Track prices for your trip" : "Price alerts are temporarily unavailable"}</Text><Text style={[styles.emptyText, { color: theme.muted }]}>{availability.priceAlerts ? "Create a price alert from a flight, hotel, or car search and we’ll help you keep an eye on price changes." : "New price alerts can’t be created right now. Please try again later."}</Text>{availability.priceAlerts ? <Pressable accessibilityRole="button" accessibilityLabel="Search flights" onPress={() => router.dismissTo("/(tabs)")} style={({ pressed }) => [styles.emptyPrimary, pressed && styles.pressed]}><Text style={styles.emptyPrimaryText}>Search flights</Text></Pressable> : null}<View style={styles.emptyBottomSpacer} /></>}</ScrollView> : null}</Shell>;
}
function routeLabel(alert: MobilePriceAlert) { return alert.origin && alert.origin.toLowerCase() !== alert.destination.toLowerCase() ? `${alert.origin} → ${alert.destination}` : alert.destination; }
const styles = StyleSheet.create({
  header: { minHeight: 62, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 8, borderBottomColor: flowColors.border, borderBottomWidth: 1 },
  center: { flex: 1, minHeight: 260, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 },
  row: { backgroundColor: "white", borderRadius: 12, borderColor: flowColors.border, borderWidth: 1, padding: 14, gap: 5 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 4 },
  cardTopRow: { flexDirection: "row", alignItems: "flex-start", gap: 11 },
  alertIconTile: { width: 40, height: 40, borderRadius: 11, borderWidth: 1, alignItems: "center", justifyContent: "center" },
  alertHeading: { flex: 1, minWidth: 0, gap: 2 },
  alertRoute: { fontSize: 17, lineHeight: 22, fontWeight: "800" },
  alertMeta: { fontSize: 13, lineHeight: 18 },
  statusPill: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 9, paddingVertical: 4 },
  statusText: { fontSize: 11, lineHeight: 14, fontWeight: "700" },
  targetBlock: { marginTop: 12, gap: 1 },
  targetLabel: { fontSize: 12, lineHeight: 16 },
  targetValue: { fontSize: 20, lineHeight: 25, fontWeight: "800" },
  monitoringText: { marginTop: 8, fontSize: 13, lineHeight: 18 },
  checkedText: { fontSize: 12, lineHeight: 17 },
  feedback: { paddingHorizontal: 16, paddingVertical: 8, flexDirection: "row", justifyContent: "space-between", gap: 8 }, error: { color: "#A4262C", flex: 1 }, link: { color: flowColors.blue, fontWeight: "800" },
  actions: { minHeight: 45, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between", borderTopWidth: 1, marginTop: 10, paddingTop: 4 }, action: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4, paddingRight: 16 }, actionText: { fontSize: 14, fontWeight: "700" }, delete: { minHeight: 44, justifyContent: "center", paddingHorizontal: 4, paddingLeft: 16 }, deleteText: { color: "#B4232C", fontSize: 14, fontWeight: "700" },
  input: { minHeight: 50, borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, marginTop: 5 }, multiline: { minHeight: 92, textAlignVertical: "top", paddingTop: 12 }, success: { color: "#16885B", fontWeight: "700" },
  emptyContent: { flexGrow: 1, alignItems: "center", paddingHorizontal: 24 }, emptyTopSpacer: { flexGrow: .72, minHeight: 28 }, illustration: { alignSelf: "center" }, illustrationGap: { height: 66 }, illustrationGapShort: { height: 55 }, emptyTitle: { maxWidth: 330, fontSize: 23, lineHeight: 30, fontWeight: "800", textAlign: "center" }, emptyText: { width: "86%", maxWidth: 380, fontSize: 15, lineHeight: 22, textAlign: "center", marginTop: 14 }, emptyPrimary: { width: 208, minHeight: 50, marginTop: 31, borderRadius: 10, paddingHorizontal: 24, alignItems: "center", justifyContent: "center", backgroundColor: flowColors.blue }, emptyPrimaryText: { color: flowColors.white, fontSize: 15, fontWeight: "800" }, emptyBottomSpacer: { flexGrow: 1, minHeight: 24 }, pressed: { opacity: .68 },
});
