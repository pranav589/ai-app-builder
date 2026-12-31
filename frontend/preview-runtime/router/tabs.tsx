// Tabs for the preview. <Tabs> is expo-router's own; <NativeTabs> (UITabBarController / Material bottom navigation on
// the phone) is expo-router's tab navigator with the platform's bar drawn here: the web build of NativeTabs is a
// desktop-style bar.

import * as React from "react"
import * as RN from "react-native-web"
import { Tabs } from "expo-router"
import { useRouteNode } from "expo-router/build/Route"
import { previewIcon } from "@app/shared/app-project/icons"

import { config } from "../bridge"
import * as native from "../shims/native"
import { useTheme } from "../shims/theme"
import { INSETS, InsetsContext, icons } from "../shims/ui"

const Icon = icons.Ionicons

type Options = Record<string, unknown>
type TabsProps = { screenOptions?: Options | ((args: never) => Options); children?: React.ReactNode; [k: string]: unknown }

const pretty = (s: string) => s.replace(/\/index$/, "").replace(/[-_/]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) || "Home"

/** A tab screen's body ends where the tab bar starts, and the bar already carries the home-indicator inset, so a screen sees none below it (as on a device). */
function TabBody({ bottom, children }: { bottom: number; children: React.ReactNode }) {
  const insets = React.useContext(InsetsContext)
  const value = React.useMemo(() => ({ ...insets, bottom }), [insets, bottom])
  return <InsetsContext.Provider value={value}>{children}</InsetsContext.Provider>
}

function withScene(screenOptions: TabsProps["screenOptions"], extra: Options): TabsProps["screenOptions"] {
  if (typeof screenOptions === "function") return (args: never) => ({ ...extra, ...screenOptions(args) })
  return { ...extra, ...screenOptions }
}

function PreviewTabsView({ screenOptions, ...props }: TabsProps) {
  const t = useTheme()
  return (
    <TabBody bottom={0}>
      <Tabs {...props} screenOptions={withScene(screenOptions, { safeAreaInsets: INSETS, sceneStyle: { backgroundColor: t.colors.background } }) as never} />
    </TabBody>
  )
}
export const PreviewTabs = Object.assign(PreviewTabsView, { Screen: Tabs.Screen, Protected: Tabs.Protected })

// ---------------------------------------------------------------- native tabs

type TriggerSpec = { name: string; label?: string; icon?: { sf?: string | { default?: string; selected?: string }; md?: string }; badge?: string; hidden?: boolean }

const TriggerLabel = (_p: { children?: React.ReactNode; hidden?: boolean }) => null
const TriggerIcon = (_p: { sf?: unknown; md?: string; src?: unknown; drawable?: string }) => null
const TriggerBadge = (_p: { children?: React.ReactNode; hidden?: boolean }) => null
const TriggerVectorIcon = (_p: { family?: unknown; name?: string }) => null
function NativeTabsTrigger(_p: { name: string; hidden?: boolean; children?: React.ReactNode }) {
  return null
}
NativeTabsTrigger.Label = TriggerLabel
NativeTabsTrigger.Icon = TriggerIcon
NativeTabsTrigger.Badge = TriggerBadge
NativeTabsTrigger.VectorIcon = TriggerVectorIcon

const textContent = (n: React.ReactNode): string =>
  typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textContent).join("") : ""

function readTriggers(children: React.ReactNode): TriggerSpec[] {
  const out: TriggerSpec[] = []
  React.Children.forEach(children, (c) => {
    if (!React.isValidElement(c) || c.type !== NativeTabsTrigger) return
    const p = c.props as { name: string; hidden?: boolean; children?: React.ReactNode }
    const spec: TriggerSpec = { name: p.name, hidden: p.hidden }
    React.Children.forEach(p.children, (part) => {
      if (!React.isValidElement(part)) return
      const pp = part.props as Record<string, unknown>
      if (part.type === TriggerLabel && !pp.hidden) spec.label = textContent(pp.children as React.ReactNode)
      if (part.type === TriggerIcon) spec.icon = { sf: pp.sf as NonNullable<TriggerSpec["icon"]>["sf"], md: pp.md as string }
      if (part.type === TriggerVectorIcon) spec.icon = { md: pp.name as string }
      if (part.type === TriggerBadge && !pp.hidden) spec.badge = textContent(pp.children as React.ReactNode) || " "
    })
    out.push(spec)
  })
  return out
}

function nativeIconName(icon: TriggerSpec["icon"], focused: boolean): string {
  if (!icon) return focused ? "ellipse" : "ellipse-outline"
  const sf = typeof icon.sf === "string" ? icon.sf : focused ? (icon.sf?.selected ?? icon.sf?.default) : icon.sf?.default
  return previewIcon({ sf, md: icon.md }, focused) ?? previewIcon({ md: icon.md }, focused) ?? (focused ? "ellipse" : "ellipse-outline")
}

type NativeTabsProps = {
  children?: React.ReactNode
  hidden?: boolean
  screenLayout?: React.ComponentProps<typeof Tabs>["screenLayout"]
  tintColor?: string
  backgroundColor?: string
  iconColor?: string | { default?: string; selected?: string }
  labelStyle?: { color?: string; default?: { color?: string }; selected?: { color?: string } }
  badgeBackgroundColor?: string
  labelVisibilityMode?: string
  [k: string]: unknown
}

type BarRoute = { key: string; name: string }
type BarProps = {
  state: { index: number; routes: BarRoute[] }
  emitter: { emit(e: { type: "tabPress"; target: string; canPreventDefault: true }): { defaultPrevented: boolean } }
  navigateToTab(routeKey: string): void
}

function NativeTabBar({ state, emitter, navigateToTab, specs, props }: BarProps & { specs: TriggerSpec[]; props: NativeTabsProps }) {
  const t = useTheme()
  const { tintColor, backgroundColor, iconColor, labelStyle, badgeBackgroundColor, labelVisibilityMode } = props
  const ios = config.platform === "ios"
  const selectedColor = (typeof iconColor === "object" ? iconColor.selected : undefined) ?? tintColor ?? labelStyle?.selected?.color ?? t.colors.primary
  const idleColor = (typeof iconColor === "object" ? iconColor.default : iconColor) ?? labelStyle?.default?.color ?? labelStyle?.color ?? t.colors.textMuted
  const focusedKey = state.routes[state.index]?.key
  // The routes here are the visible tabs, in the order their triggers are declared.
  const tabs = state.routes.map((route) => ({ route, spec: specs.find((s) => s.name === route.name) ?? { name: route.name } }))
  if (props.hidden || !tabs.length) return null

  const bar = (
    <RN.View
      style={
        ios
          ? { flexDirection: "row", marginHorizontal: 20, height: 62, borderRadius: 31, paddingHorizontal: 6, alignItems: "center", overflow: "hidden" }
          : { flexDirection: "row", height: 80, alignItems: "center", justifyContent: "center", backgroundColor: backgroundColor ?? t.colors.surface }
      }
    >
      {ios &&
        React.createElement("div", {
          "aria-hidden": true,
          style: {
            position: "absolute",
            inset: 0,
            borderRadius: 31,
            background: backgroundColor ?? (t.dark ? "rgba(40,40,44,0.72)" : "rgba(255,255,255,0.72)"),
            backdropFilter: "blur(24px) saturate(1.8)",
            WebkitBackdropFilter: "blur(24px) saturate(1.8)",
            boxShadow: t.dark ? "0 8px 28px rgba(0,0,0,.5), inset 0 0 0 0.5px rgba(255,255,255,.12)" : "0 8px 28px rgba(16,24,40,.14), inset 0 0 0 0.5px rgba(0,0,0,.06)",
          },
        })}
      {tabs.map(({ spec, route }) => {
        const focused = route.key === focusedKey
        const color = focused ? selectedColor : idleColor
        return (
          <RN.Pressable
            key={spec.name}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            onPress={() => {
              void native.Haptics.selectionAsync()
              const event = emitter.emit({ type: "tabPress", target: route.key, canPreventDefault: true })
              if (!focused && !event.defaultPrevented) navigateToTab(route.key)
            }}
            // The Material bar caps an item at 168dp and centres the lot, so two tabs on a wide phone sit closer than halves.
            style={{ flex: 1, maxWidth: ios ? undefined : 168, height: ios ? 52 : 64, alignItems: "center", justifyContent: "center", gap: ios ? 2 : 4, borderRadius: 26 }}
          >
            <RN.View
              style={
                // Material 3 navigation bar: a 64 x 32 indicator pill behind a 24 icon, label 4 below it.
                !ios
                  ? { width: 64, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center", backgroundColor: focused ? t.colors.primarySoft : "transparent" }
                  : focused
                    ? { paddingHorizontal: 18, paddingVertical: 2, borderRadius: 18, backgroundColor: t.dark ? "rgba(255,255,255,0.10)" : "rgba(0,0,0,0.05)" }
                    : { paddingHorizontal: 18, paddingVertical: 2 }
              }
            >
              <Icon name={nativeIconName(spec.icon, ios && focused)} size={24} color={color} />
              {spec.badge && (
                <RN.View style={{ position: "absolute", top: -2, right: 8, minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, backgroundColor: badgeBackgroundColor ?? t.colors.danger, alignItems: "center", justifyContent: "center" }}>
                  <RN.Text style={{ color: "#fff", fontSize: 10, fontWeight: "700" }}>{spec.badge.trim()}</RN.Text>
                </RN.View>
              )}
            </RN.View>
            {labelVisibilityMode !== "unlabeled" && <RN.Text style={{ fontSize: ios ? 10 : 12, fontWeight: focused ? "600" : "500", color }}>{spec.label ?? pretty(spec.name)}</RN.Text>}
          </RN.Pressable>
        )
      })}
    </RN.View>
  )
  // iOS 26: the glass bar floats over the screen. Android's bar sits below the content.
  return (
    <RN.View style={ios ? { position: "absolute", left: 0, right: 0, bottom: 0, paddingBottom: Math.max(0, INSETS.bottom - 8), paddingTop: 6 } : { paddingBottom: INSETS.bottom, backgroundColor: backgroundColor ?? t.colors.surface }}>
      {bar}
    </RN.View>
  )
}

/** expo-router/native-tabs: the platform tab bar. */
function NativeTabsView(props: NativeTabsProps) {
  const t = useTheme()
  // A tab whose screen isn't written yet (screens are built in parallel) has no route to show: declaring it only gets a warning.
  const routes = new Set(useRouteNode()?.children.map((c) => c.route))
  const specs = readTriggers(props.children).filter((s) => routes.has(s.name) || routes.has(`${s.name}/index`))
  // On iOS the content runs under the floating bar, so the screen's bottom safe area is the whole bar (the kit pads for it).
  const bottom = config.platform === "ios" ? 6 + 62 + Math.max(0, INSETS.bottom - 8) : 0
  return (
    <TabBody bottom={bottom}>
      <Tabs
        // iOS cross-fades between native tabs itself; on Android the app's layout animates them (screenLayout).
        screenOptions={{ headerShown: false, animation: config.platform === "ios" ? "fade" : "none", sceneStyle: { backgroundColor: t.colors.background } }}
        screenLayout={props.screenLayout}
        tabBar={(bar) => <NativeTabBar {...(bar as unknown as BarProps)} specs={specs} props={props} />}
      >
        {/* As on the phone, only a route with a trigger is a tab. */}
        {specs.map((s) => (
          <Tabs.Screen key={s.name} name={s.name} options={{ hidden: !!s.hidden }} />
        ))}
      </Tabs>
    </TabBody>
  )
}
export const NativeTabs = Object.assign(NativeTabsView, { Trigger: NativeTabsTrigger })
