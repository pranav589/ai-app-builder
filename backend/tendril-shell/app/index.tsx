import { useFocusEffect, useRouter } from "expo-router"
import { useCallback, useState } from "react"
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"

import { UpdateCard } from "@/components/update-card"
import { host, type Recent } from "@/lib/host"
import { openProject } from "@/lib/open"
import { useColors } from "@/lib/theme"

const nameOf = (app: Recent) => app.name ?? app.url.match(/\/api\/device\/([^/]+)/)?.[1] ?? app.url

function ago(timestamp: number) {
  const minutes = Math.max(0, Math.round((Date.now() - timestamp) / 60_000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)} h ago`
  return `${Math.round(minutes / (60 * 24))} d ago`
}

export default function Home() {
  const router = useRouter()
  const colors = useColors()
  const insets = useSafeAreaInsets()
  const [recent, setRecent] = useState<Recent[]>([])
  const [opening, setOpening] = useState(false)

  useFocusEffect(
    useCallback(() => {
      setRecent([...(host?.recentApps() ?? [])].sort((a, b) => b.timestamp - a.timestamp))
    }, [])
  )

  function open(app: Recent) {
    // Stays up until the project replaces this screen.
    setOpening(true)
    openProject(app.url, () => router.push("/settings")).then(
      (opened) => !opened && setOpening(false),
      () => {
        Alert.alert("This app couldn't be opened", "Open the project in Tendril on your computer, then try again.")
        setOpening(false)
      }
    )
  }

  return (
    <View style={[styles.screen, { paddingTop: insets.top + 24, paddingBottom: insets.bottom + 16 }]}>
      <View style={styles.header}>
        <Text style={[styles.title, { color: colors.text }]}>Tendril</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Settings" onPress={() => router.push("/settings")} hitSlop={12}>
          <Text style={[styles.link, { color: colors.muted }]}>Settings</Text>
        </Pressable>
      </View>
      <Text style={[styles.hint, { color: colors.muted }]}>In Tendril, open your project and choose Open on your phone. Then scan the QR code.</Text>
      <UpdateCard />
      <Pressable accessibilityRole="button" onPress={() => router.push("/scan")} style={[styles.scan, { backgroundColor: colors.accent }]}>
        <Text style={[styles.scanLabel, { color: colors.onAccent }]}>Scan QR code</Text>
      </Pressable>

      <Text style={[styles.section, { color: colors.muted }]}>Recent projects</Text>
      <FlatList
        data={recent}
        keyExtractor={(app) => app.url}
        contentContainerStyle={{ gap: 10 }}
        ListEmptyComponent={<Text style={[styles.hint, { color: colors.muted }]}>Projects you open show up here.</Text>}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => open(item)} style={[styles.card, { backgroundColor: colors.card }]}>
            <Text numberOfLines={1} style={[styles.cardTitle, { color: colors.text }]}>
              {nameOf(item)}
            </Text>
            <Text style={[styles.cardMeta, { color: colors.muted }]}>Opened {ago(item.timestamp)}</Text>
          </Pressable>
        )}
      />
      {opening && (
        <View style={[StyleSheet.absoluteFill, styles.opening, { backgroundColor: colors.background }]}>
          <ActivityIndicator />
          <Text style={{ color: colors.text, fontSize: 16 }}>Opening your app...</Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 24, gap: 12 },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 32, fontWeight: "600" },
  link: { fontSize: 16 },
  hint: { fontSize: 16, lineHeight: 24 },
  scan: { alignItems: "center", borderRadius: 14, paddingVertical: 16, marginVertical: 8 },
  scanLabel: { fontSize: 17, fontWeight: "600" },
  section: { fontSize: 14, marginTop: 16 },
  card: { borderRadius: 16, padding: 16, gap: 4 },
  cardTitle: { fontSize: 17, fontWeight: "500" },
  cardMeta: { fontSize: 13 },
  opening: { alignItems: "center", justifyContent: "center", gap: 16 },
})
