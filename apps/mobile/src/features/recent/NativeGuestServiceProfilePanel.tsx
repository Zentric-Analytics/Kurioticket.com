import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { guestServiceProfileRequest, type GuestProfile } from "../../storage/guestServiceProfile";
import { useAppTheme } from "../../theme/AppTheme";

export function NativeGuestServiceProfilePanel() {
  const { theme } = useAppTheme();
  const [available, setAvailable] = useState(false);
  const [profile, setProfile] = useState<GuestProfile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let mounted = true;
    void guestServiceProfileRequest("GET").then((data) => {
      if (mounted) { setAvailable(!!data.available); setProfile(data.profile); }
    }).catch(() => {});
    return () => { mounted = false; };
  }, []);
  async function change(method: "GET" | "POST" | "DELETE") {
    if (busy) return;
    setBusy(true); setError("");
    try {
      await guestServiceProfileRequest(method);
      const data = await guestServiceProfileRequest("GET");
      setAvailable(!!data.available); setProfile(data.profile);
    } catch { setError("Unable to update guest history. Please retry."); }
    finally { setBusy(false); }
  }
  if (!available && !profile) return null;
  return <View style={{ width: "100%", paddingTop: 20, gap: 8 }}>
    <Text style={{ color: theme.text, fontWeight: "600", fontSize: 16 }}>Guest search history</Text>
    <Text style={{ color: theme.muted }}>Keep your searches and provider handoffs together on this device for up to 90 days, independently of Analytics.</Text>
    {profile ? <>
      <Text style={{ color: theme.muted, fontSize: 12 }}>Guest reference: {profile.id}</Text>
      <Pressable disabled={busy} onPress={() => void change("GET")} accessibilityRole="button"><Text style={{ color: theme.text }}>Refresh history</Text></Pressable>
      <Pressable disabled={busy} onPress={() => void change("DELETE")} accessibilityRole="button"><Text style={{ color: theme.text }}>Reset guest history</Text></Pressable>
      <Text style={{ color: theme.muted, fontSize: 12 }}>Reset removes the history association, not necessary operational records.</Text>
      {profile.searches.map((s) => <Text key={"s"+s.id} style={{ color: theme.text }}>{s.type} · {[s.origin,s.destination].filter(Boolean).join(" → ") || "Search"} · {new Date(s.createdAt).toLocaleString()}</Text>)}
      {profile.handoffs.map((h) => <Text key={"h"+h.id} style={{ color: theme.text }}>{h.type} · {h.provider} · {h.route || "Handoff"} · {new Date(h.createdAt).toLocaleString()}</Text>)}
    </> : <Pressable disabled={busy} onPress={() => void change("POST")} accessibilityRole="button"><Text style={{ color: theme.text, fontWeight: "600" }}>Keep my guest search history</Text></Pressable>}
    {!!error && <Text accessibilityRole="alert" style={{ color: theme.text }}>{error}</Text>}
  </View>;
}
