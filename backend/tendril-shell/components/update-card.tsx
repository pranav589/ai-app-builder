import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native"

import { useColors } from "@/lib/theme"
import { canSelfUpdate, useAppUpdate } from "@/lib/update"

/** The newer Tendril app, when there is one. In Settings (`always`) it also says when there isn't. */
export function UpdateCard({ always = false }: { always?: boolean }) {
  const colors = useColors()
  const { status, latest, error, check, start } = useAppUpdate()
  const busy = status === "downloading" || status === "confirm" || status === "checking"
  if (!canSelfUpdate) return null
  if (!always && status !== "available" && status !== "downloading" && status !== "confirm") return null

  const title = {
    checking: "Checking for updates...",
    current: "The Tendril app is up to date",
    available: `Tendril app ${latest?.version} is ready`,
    downloading: "Downloading the update...",
    confirm: "Confirm the update in the Android window",
    unavailable: "Couldn't check for updates",
  }[status]
  const action = status === "available" ? { label: "Update", run: start } : !busy ? { label: status === "current" ? "Check again" : "Try again", run: check } : null

  return (
    <View style={[styles.card, { backgroundColor: colors.card }]}>
      <View style={styles.row}>
        <Text style={[styles.title, { color: colors.text }]}>{title}</Text>
        {busy && <ActivityIndicator />}
      </View>
      {error && <Text style={[styles.error, { color: colors.muted }]}>{error}</Text>}
      {action && (
        <Pressable accessibilityRole="button" onPress={action.run} style={[styles.button, { backgroundColor: colors.accent }]}>
          <Text style={[styles.buttonLabel, { color: colors.onAccent }]}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: 16, gap: 10 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  title: { flex: 1, fontSize: 17, fontWeight: "500" },
  error: { fontSize: 14 },
  button: { alignItems: "center", borderRadius: 12, paddingVertical: 12 },
  buttonLabel: { fontSize: 16, fontWeight: "600" },
})
