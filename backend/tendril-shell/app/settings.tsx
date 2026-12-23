import Constants from "expo-constants"
import { requireOptionalNativeModule } from "expo"
import { useRouter } from "expo-router"
import { Alert, Pressable, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { UpdateCard } from "@/components/update-card"
import { host } from "@/lib/host"
import { useColors } from "@/lib/theme"

const application = requireOptionalNativeModule<{ nativeApplicationVersion?: string; nativeBuildVersion?: string }>("ExpoApplication")

export default function Settings() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()

  function clearHistory() {
    Alert.alert("Clear recent projects?", "They open again when you scan their QR code.", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: () => host?.clearRecentApps() },
    ])
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 24 }]}>
      <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12}>
        <Text style={[styles.link, { color: colors.muted }]}>Back</Text>
      </Pressable>
      <Text style={[styles.title, { color: colors.text }]}>Settings</Text>
      <View style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.label, { color: colors.muted }]}>Tendril app</Text>
        <Text style={[styles.value, { color: colors.text }]}>
          {application?.nativeApplicationVersion ?? "Not running in the Tendril app"} {application?.nativeBuildVersion ? `(build ${application.nativeBuildVersion})` : ""}
        </Text>
        <Text style={[styles.label, { color: colors.muted }]}>Home screen</Text>
        <Text style={[styles.value, { color: colors.text }]}>{Constants.expoConfig?.version ?? "-"}</Text>
      </View>
      <UpdateCard always />
      <Pressable accessibilityRole="button" onPress={clearHistory} style={[styles.card, { backgroundColor: colors.card }]}>
        <Text style={[styles.value, { color: colors.text }]}>Clear recent projects</Text>
      </Pressable>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, gap: 16 },
  title: { fontSize: 32, fontWeight: "600" },
  link: { fontSize: 16 },
  card: { borderRadius: 16, padding: 16, gap: 4 },
  label: { fontSize: 13, marginTop: 8 },
  value: { fontSize: 17 },
})
