import { Pressable, Text, View } from "react-native";
import { useAppTheme } from "../../theme/AppTheme";
import { appFonts } from "../../theme/typography";
import { ui } from "./SearchUi";

export function HotelFilterOptionsStatus({ error, onRetry }: { error: boolean; onRetry?: () => void }) {
  const { theme } = useAppTheme();
  return <View accessibilityLiveRegion="polite" style={{ gap: 8, paddingVertical: 16 }}>
    <Text style={{ color: theme.textSecondary, fontFamily: appFonts.regular }}>
      {error ? "Filters are unavailable. You can still browse your results." : "Updating filters. You can still browse your results."}
    </Text>
    {error && onRetry ? <Pressable accessibilityRole="button" accessibilityLabel="Retry hotel filters" onPress={onRetry} style={{ minHeight: 44, justifyContent: "center" }}>
      <Text style={{ color: ui.blue, fontFamily: appFonts.semibold }}>Retry filters</Text>
    </Pressable> : null}
  </View>;
}
