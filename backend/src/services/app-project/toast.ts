// The message an app shows after saving, changing or deleting something ("toast/index.tsx"), a platform file like the
// kits: the data hooks call it, and the root layout the manifest compiler writes mounts it (shared/manifest/compile.ts).

export const TOAST_PATH = "toast/index.tsx"

export const TOAST_SOURCE = `// Platform module: short success and error messages over the app. Import, never rewrite.
import { Ionicons } from "@expo/vector-icons"
import { useEffect, useSyncExternalStore } from "react"
import { StyleSheet, Text, View } from "react-native"
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { STYLE } from "@/kit/style"
import { useTokens } from "@/kit/tokens"
import { useMotion } from "@/motion"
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

/** The same function, saying \`text\` once it has run, and returning what it returns (a created record). */
export function announce<A extends unknown[], R>(text: string, fn: (...args: A) => R) {
  return (...args: A): R => {
    const result = fn(...args)
    toast.success(text)
    return result
  }
}

/** Mounted once, by the root layout: it outlives the screen that saved, which has often closed by then. */
export function Toaster() {
  const message = useSyncExternalStore(subscribe, read, read)
  const t = useTheme()
  const { type } = useTokens()
  const motion = useMotion()
  const insets = useSafeAreaInsets()
  const shown = useSharedValue(0)
  // The app's own choice (kit/style.ts). Bottom sits above a tab bar.
  const { position = "top", variant = "card", icon = true } = STYLE.toast ?? {}
  const from = position === "bottom" ? 24 : -24
  const entrance = useAnimatedStyle(() => ({ opacity: Math.min(shown.value, 1), transform: [{ translateY: (1 - shown.value) * from }, { scale: 0.94 + 0.06 * shown.value }] }), [from, shown])

  useEffect(() => {
    if (!message) return
    const stay = message.tone === "error" ? 5000 : 2500
    shown.value = 0
    shown.value = motion.reduced ? withTiming(1, { duration: 120 }) : withSpring(1, motion.spring)
    const leave = setTimeout(() => (shown.value = withTiming(0, { duration: 180 })), stay)
    const clear = setTimeout(() => publish(null), stay + 200)
    return () => {
      clearTimeout(leave)
      clearTimeout(clear)
    }
  }, [message, motion.reduced])

  if (!message) return null
  const color = message.tone === "error" ? t.colors.danger : t.colors.success
  const solid = variant === "solid"
  const pill = variant === "pill"
  const edge = position === "bottom" ? { bottom: insets.bottom + 72 } : { top: insets.top + 8 }
  const ink = solid ? t.colors.surface : t.colors.text
  const badge = pill ? 22 : 30
  return (
    <View pointerEvents="none" style={[styles.host, edge]}>
      <Animated.View accessibilityRole="alert" accessibilityLiveRegion="polite" style={[styles.card, pill ? styles.pill : null, { backgroundColor: solid ? color : t.colors.surface, borderColor: solid ? color : t.colors.border }, icon ? null : styles.bare, entrance]}>
        {icon ? (
          <View style={[styles.badge, { width: badge, height: badge }]}>
            <View style={[StyleSheet.absoluteFill, styles.round, { backgroundColor: solid ? t.colors.surface : color, opacity: solid ? 0.22 : 1 }]} />
            <Ionicons name={message.tone === "error" ? "alert" : "checkmark"} size={pill ? 14 : 18} color={t.colors.surface} />
          </View>
        ) : null}
        <Text style={[type.label, styles.text, { color: ink }]} numberOfLines={3}>{message.text}</Text>
      </Animated.View>
    </View>
  )
}

const styles = StyleSheet.create({
  host: { position: "absolute", left: 16, right: 16, alignItems: "center", zIndex: 1000 },
  card: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 12, minWidth: 200, maxWidth: 420, padding: 12, paddingHorizontal: 16, borderRadius: 20, borderWidth: StyleSheet.hairlineWidth, boxShadow: "0px 12px 32px rgba(0, 0, 0, 0.16), 0px 2px 6px rgba(0, 0, 0, 0.08)" },
  pill: { minWidth: 0, gap: 8, padding: 8, paddingRight: 16, borderRadius: 999 },
  bare: { justifyContent: "center", paddingVertical: 14, paddingHorizontal: 20 },
  badge: { alignItems: "center", justifyContent: "center" },
  round: { borderRadius: 999 },
  text: { flexShrink: 1, fontSize: 14, lineHeight: 19 },
})
`
