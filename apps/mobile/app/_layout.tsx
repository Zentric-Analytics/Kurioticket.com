import { Stack, usePathname } from "expo-router";
import { useFonts } from "expo-font";
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
  Inter_800ExtraBold,
  Inter_900Black,
} from "@expo-google-fonts/inter";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import * as Updates from "expo-updates";
import Constants from "expo-constants";
import { configurePreviewSoftwareReader } from "../src/diagnostics/softwareReport";
import { AppThemeProvider, useAppTheme } from "../src/theme/AppTheme";
import { useEffect } from "react";
import { buildStartupLog } from "../src/diagnostics/buildDiagnostics";
import { getRuntimeDiagnostics } from "../src/diagnostics/runtimeDiagnostics";
import { recordNativeUpdateFailures } from "../src/diagnostics/nativeUpdateDiagnostics";
import { AppState, Platform, View } from "react-native";
import { FeatureAvailabilityProvider } from "../src/features/availability/FeatureAvailability";
import { MobileLocalizationProvider } from "../src/localization/MobileLocalizationProvider";
import { createForegroundUpdateHandler, ensureLatestUpdate } from "../src/updates/ensureLatestUpdate";
import { startVisitorIdentity } from "../src/features/privacy/visitorIdentity";
import { useNativePresence } from "../src/features/privacy/useNativePresence";
import { useNativePageViews } from "../src/features/privacy/useNativePageViews";
import { NativeFirstVisitPrivacyPrompt } from "../src/features/privacy/AnalyticsConsentControl";
import { MobileRecoveryBoundary } from "../src/features/auth/MobileRecoveryBoundary";

SplashScreen.preventAutoHideAsync().catch(() => {});
// Registration is pure. Read existing constants only for an approved request.
configurePreviewSoftwareReader(() => {
  const platform = Platform.OS;
  const embedded = Updates.isEmbeddedLaunch;
  return { platform, runtime: Updates.runtimeVersion, updateId: Updates.updateId, channel: Updates.channel,
    isEmbeddedLaunch: embedded,
    ...(platform === "ios" ? { nativeBuild: Constants.platform?.ios?.buildNumber, buildSource: "ios-bundle" } : {}) };
});

export default function RootLayout() {
  const pathname = usePathname();
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    Inter_800ExtraBold,
    Inter_900Black,
  });
  useEffect(() => { console.info(buildStartupLog(getRuntimeDiagnostics())); }, []);
  useEffect(() => { if (Updates.isEnabled) void recordNativeUpdateFailures(() => Updates.readLogEntriesAsync(60_000)); }, []);
  useEffect(() => startVisitorIdentity(), []);
  useEffect(() => {
    const handleAppStateChange = createForegroundUpdateHandler(
      () => ensureLatestUpdate(Updates),
      AppState.currentState,
    );
    const subscription = AppState.addEventListener("change", handleAppStateChange);
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    if (fontError && __DEV__) console.warn("Inter fonts failed to load; continuing with system fonts.");
  }, [fontError]);
  useEffect(() => {
    if ((!fontsLoaded && !fontError) || pathname === "/") return;
    const frame = requestAnimationFrame(() => void SplashScreen.hideAsync().catch(() => undefined));
    return () => cancelAnimationFrame(frame);
  }, [fontError, fontsLoaded, pathname]);

  if (!fontsLoaded && !fontError) return null;

  return <AppThemeProvider><MobileLocalizationProvider><FeatureAvailabilityProvider><ThemedRootLayout /></FeatureAvailabilityProvider></MobileLocalizationProvider></AppThemeProvider>;
}

function ThemedRootLayout() {
  const { theme } = useAppTheme();
  useNativePresence();
  useNativePageViews();
  return (
    <View style={{ flex: 1 }}>
      <StatusBar style={theme.dark ? "light" : "dark"} backgroundColor={theme.background} />
      <MobileRecoveryBoundary><Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: theme.background },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="email-auth" options={{ gestureEnabled: false }} />
        <Stack.Screen name="home" />
        <Stack.Screen name="welcome" />
        <Stack.Screen name="connection-status" />
        <Stack.Screen name="hotel-results" options={{ gestureEnabled: true }} />
        <Stack.Screen name="flight-details" options={{ animation: "ios_from_right", gestureEnabled: true }} />
      </Stack></MobileRecoveryBoundary>
      <NativeFirstVisitPrivacyPrompt />
    </View>
  );
}
