// Hand-written tab bars, following the rules the coder is given (prompts.ts tabBarBlock): they prove the layout, the kit's
// padding and the gates work with bars of very different shapes, with no model involved.

const IMPORTS = `import * as React from "react"
import { Pressable, Text, View } from "react-native"
import Ionicons from "@expo/vector-icons/Ionicons"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { useTokens } from "@/kit"
import { useTheme } from "@/theme"
import type { TabBarProps } from "@/lib/tab-bar"
`

/** A floating pill whose highlight slides to the active tab. */
export const FLOATING_PILL = `${IMPORTS}
export default function AppTabBar({ tabs, activeIndex }: TabBarProps) {
  const t = useTheme()
  const { type } = useTokens()
  const insets = useSafeAreaInsets()
  const [width, setWidth] = React.useState(0)
  const x = useSharedValue(activeIndex)
  React.useEffect(() => {
    x.set(withSpring(activeIndex, { damping: 18, stiffness: 180 }))
  }, [activeIndex, x])
  const item = width / tabs.length
  const slide = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() * item }] }), [x, item])
  return (
    <View pointerEvents="box-none" style={{ paddingHorizontal: t.spacing.xl, paddingTop: t.spacing.sm, paddingBottom: Math.max(insets.bottom, t.spacing.md) }}>
      <View style={{ padding: 6, borderRadius: 999, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border, boxShadow: "0px 8px 24px rgba(0,0,0,0.16)" }}>
        <View onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ flexDirection: "row" }}>
          <Animated.View style={[{ position: "absolute", top: 0, bottom: 0, left: 0, width: item, borderRadius: 999, backgroundColor: t.colors.primary }, slide]} />
          {tabs.map((tab) => (
            <Pressable key={tab.id} {...tab.button} style={{ flex: 1, minWidth: 0, height: 52, alignItems: "center", justifyContent: "center", gap: 2 }}>
              <Ionicons name={tab.active ? tab.activeIcon : tab.icon} size={22} color={tab.active ? t.colors.onPrimary : t.colors.textMuted} />
              <Text numberOfLines={1} style={[type.caption, { color: tab.active ? t.colors.onPrimary : t.colors.textMuted }]}>{tab.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  )
}
`

/** A full-width bar whose active icon is lifted into a circle above it. */
export const RAISED_CIRCLE = `${IMPORTS}
export default function AppTabBar({ tabs }: TabBarProps) {
  const t = useTheme()
  const { type } = useTokens()
  const insets = useSafeAreaInsets()
  return (
    <View pointerEvents="box-none" style={{ paddingTop: 24 }}>
      <View style={{ position: "absolute", top: 24, left: 0, right: 0, bottom: 0, backgroundColor: t.colors.surface, borderTopWidth: 1, borderColor: t.colors.border }} />
      <View style={{ flexDirection: "row", paddingBottom: insets.bottom }}>
        {tabs.map((tab) => (
          <Pressable key={tab.id} {...tab.button} style={{ flex: 1, minWidth: 0, height: 60, alignItems: "center", justifyContent: "flex-end", paddingBottom: 8, gap: 4 }}>
            <View style={tab.active ? { position: "absolute", top: -24, width: 56, height: 56, borderRadius: 28, alignItems: "center", justifyContent: "center", backgroundColor: t.colors.primary, borderWidth: 4, borderColor: t.colors.background } : undefined}>
              <Ionicons name={tab.active ? tab.activeIcon : tab.icon} size={24} color={tab.active ? t.colors.onPrimary : t.colors.textMuted} />
            </View>
            <Text numberOfLines={1} style={[type.caption, { color: tab.active ? t.colors.text : t.colors.textMuted }]}>{tab.label}</Text>
          </Pressable>
        ))}
      </View>
    </View>
  )
}
`

/** Icons only, the active one growing to show its label. */
export const EXPANDING_LABEL = `${IMPORTS}
export default function AppTabBar({ tabs }: TabBarProps) {
  const t = useTheme()
  const { type } = useTokens()
  const insets = useSafeAreaInsets()
  return (
    <View style={{ flexDirection: "row", justifyContent: "space-around", gap: 4, paddingTop: 8, paddingHorizontal: 12, paddingBottom: insets.bottom + 8, backgroundColor: t.colors.surface, borderTopWidth: 1, borderColor: t.colors.border }}>
      {tabs.map((tab) => (
        <Pressable key={tab.id} {...tab.button} style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minWidth: 48, height: 48, paddingHorizontal: 14, borderRadius: 24, backgroundColor: tab.active ? t.colors.primarySoft : "transparent" }}>
          <Ionicons name={tab.active ? tab.activeIcon : tab.icon} size={24} color={tab.active ? t.colors.primary : t.colors.textMuted} />
          {tab.active ? <Text numberOfLines={1} style={[type.label, { color: t.colors.primary }]}>{tab.label}</Text> : null}
        </Pressable>
      ))}
    </View>
  )
}
`
