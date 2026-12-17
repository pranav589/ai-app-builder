// The message an app shows after saving, changing or deleting something ("toast/index.tsx"), a platform file like the
// kits: the data hooks call it, and the root layout the manifest compiler writes mounts it (shared/manifest/compile.ts).

export const TOAST_PATH = "toast/index.tsx"

export const TOAST_SOURCE = `// Platform module: short success and error messages over the app. Import, never rewrite.
import { Ionicons } from "@expo/vector-icons"
import { useEffect, useSyncExternalStore } from "react"
import { StyleSheet, Text, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useTheme } from "@/theme"

type Message = { id: number; text: string; tone: "success" | "error" }

let current: Message | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const read = () => current

function publish(message: Message | null) {
  current = message
  listeners.forEach((listener) => listener())
}

let count = 0
const show = (tone: Message["tone"]) => (text: string) => publish({ id: ++count, text, tone })

export const toast = { success: show("success"), error: show("error") }

/** The same function, saying \`text\` once it has run. */
export function announce<A extends unknown[]>(text: string, fn: (...args: A) => void) {
  return (...args: A) => {
    fn(...args)
    toast.success(text)
  }
}

/** Mounted once, by the root layout: it outlives the screen that saved, which has often closed by then. */
export function Toaster() {
  const message = useSyncExternalStore(subscribe, read, read)
  const t = useTheme()
  const insets = useSafeAreaInsets()
  useEffect(() => {
    if (!message) return
    const timer = setTimeout(() => publish(null), message.tone === "error" ? 5000 : 2500)
    return () => clearTimeout(timer)
  }, [message])
  if (!message) return null
  const color = message.tone === "error" ? t.colors.danger : t.colors.success
  return (
    <View pointerEvents="none" style={[styles.host, { top: insets.top + 8 }]}>
      <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.card, { backgroundColor: t.colors.surface, borderColor: color }]}>
        <Ionicons name={message.tone === "error" ? "alert-circle" : "checkmark-circle"} size={20} color={color} />
        <Text style={[styles.text, { color: t.colors.text }]}>{message.text}</Text>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 1000 },
  card: { flexDirection: "row", alignItems: "center", gap: 8, maxWidth: 420, paddingHorizontal: 16, paddingVertical: 12, borderRadius: 14, borderWidth: 1, elevation: 6, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
  text: { flexShrink: 1, fontSize: 14, fontWeight: "600" },
})
`
