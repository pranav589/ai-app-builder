// The verified engine's component kit (Phase 7): a small, strictly-typed
// vocabulary of screen primitives so AI-written screens look consistent and
// stop re-deriving spacing/color boilerplate by hand. One real source file,
// used in three places:
//   - the device project: platformFiles() writes KIT_SOURCE to KIT_PATH,
//     alongside theme/index.tsx;
//   - the preview: KIT_PATH is a normal project file, so the existing
//     Sucrase-compiled module loader (preview-runtime/modules.ts
//     resolvePath) resolves "@/kit" to it like any other project file —
//     no separate preview shim needed, since the kit has no device-specific
//     behavior (unlike @/theme, which talks to a different storage key per
//     environment);
//   - the type checker: KIT_PATH is part of the same Workspace FileMap the
//     tsc gate already checks (lib/verify/gates/typecheck.ts), so it is
//     type-checked for free, no separate vendor/type-bundle entry needed.
//
// Adapted from poc/verified-code/src/sdk/kit.tsx: real theme tokens
// (@/theme's useTheme(), not the POC's own theme module) and real
// @expo/vector-icons Ionicons instead of unicode glyphs.
//
// Ownership: kit/** is platform-owned (lib/verify/ownership.ts isPlatformOwned);
// the AI imports from "@/kit" but never writes to it.

export const KIT_PATH = "kit/index.tsx"

export const KIT_SOURCE = `// Platform module: the screen component kit. Screens build their layout
// from these instead of raw View/Text boilerplate, so spacing, color and
// type scale stay consistent across the whole app. Import, never rewrite.
import * as React from "react"
import { Pressable, ScrollView, Switch, Text as RNText, TextInput, useWindowDimensions, View } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated"
import { Ionicons } from "@expo/vector-icons"
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect"
import { useTheme, type Theme } from "@/theme"
import { PressableScale, useMotion } from "@/motion"
import { TYPE, useFontsReady, useTokens, weight } from "./tokens"

export * from "./media"
export { useTokens, type Tokens } from "./tokens"

// #region props
export type IconName = React.ComponentProps<typeof Ionicons>["name"]
/** "onPrimary": text or icons sitting on a primary-filled surface (a floating add button, a selected chip); "primary" there would be invisible. */
export type Tone = "default" | "muted" | "primary" | "onPrimary" | "success" | "warning" | "danger"
export type Space = keyof Theme["spacing"]

/** Page container. Put one at the root of every screen. Scrolls by default. fab: the screen's one floating action (add, compose), drawn bottom-right on a primary circle (give text for an extended pill, e.g. "Sell"); the content gets bottom padding so nothing ends up under it, so never position a floating button yourself. dock: a persistent bar shared by the main screens (a mini audio player, a now-playing or cart bar); Screen docks it just above the tab bar with the screen margin on both sides and pads the content so nothing hides under it, so pass the element here and never position it yourself: the element is laid out in normal flow, so it has no position, left, right or bottom of its own (remove them if the component had any). */
export type ScreenProps = { children?: React.ReactNode; scroll?: boolean; padded?: boolean; fab?: { icon: IconName; label: string; onPress: () => void; text?: string }; dock?: React.ReactNode }
/** Vertical stack. */
export type StackProps = { children?: React.ReactNode; gap?: Space; align?: "start" | "center" | "end" | "stretch" }
/** Horizontal row. */
export type RowProps = { children?: React.ReactNode; gap?: Space; align?: "start" | "center" | "end"; justify?: "start" | "center" | "end" | "between"; wrap?: boolean }
/** largeTitle: a screen's one big title; title: a section-level title; heading: a block heading; body: 17pt text; callout: 15pt secondary text; caption: 13pt muted; label: 13pt semibold. */
export type TextProps = { children?: React.ReactNode; variant?: "largeTitle" | "title" | "heading" | "body" | "callout" | "caption" | "label"; tone?: Tone; align?: "left" | "center" | "right"; numberOfLines?: number }
/** Surface with padding and rounded corners. Pressable when onPress is set. variant: "elevated" (default, soft shadow), "outlined" (hairline border), "tinted" (soft primary fill, for a highlighted block). */
export type CardProps = { children?: React.ReactNode; onPress?: () => void; padding?: Space; variant?: "elevated" | "outlined" | "tinted" }
/** A floating surface over content (a mini player, a toolbar, a chip bar): Liquid Glass on iOS 26+, a solid themed surface with a hairline border everywhere else. Always use this instead of GlassView, which has no background on Android and older iOS, so the control would be invisible there. radius: "pill" for a capsule. Its children stack in a column; put a Row inside for a horizontal bar. */
export type GlassProps = { children?: React.ReactNode; padding?: Space; radius?: "md" | "lg" | "xl" | "pill" }
export type ButtonProps = { label: string; onPress: () => void; variant?: "primary" | "secondary" | "ghost" | "danger"; icon?: IconName; disabled?: boolean; fullWidth?: boolean }
export type IconButtonProps = { icon: IconName; onPress: () => void; label: string; tone?: Tone }
export type ListItemProps = { title: string; subtitle?: string; leading?: React.ReactNode; trailing?: React.ReactNode; onPress?: () => void }
/** A labelled number. */
export type StatProps = { label: string; value: string | number; caption?: string; size?: "sm" | "lg"; tone?: Tone }
/** value is a fraction from 0 to 1. */
export type ProgressBarProps = { value: number; tone?: Tone }
export type TextFieldProps = { label: string; value: string; onChangeText: (text: string) => void; placeholder?: string; keyboard?: "default" | "number" | "email"; multiline?: boolean }
export type ToggleProps = { label: string; value: boolean; onValueChange: (value: boolean) => void; description?: string }
export type EmptyStateProps = { title: string; message?: string; icon?: IconName; action?: { label: string; onPress: () => void } }
export type BadgeProps = { label: string; tone?: Tone }
export type IconProps = { name: IconName; size?: number; tone?: Tone }
export type SectionProps = { title: string; children?: React.ReactNode; action?: { label: string; onPress: () => void } }
export type DividerProps = Record<string, never>
// #endregion props

function toneColor(tone: Tone | undefined, c: Theme["colors"]) {
  switch (tone) {
    case "muted": return c.textMuted
    case "primary": return c.primary
    case "onPrimary": return c.onPrimary
    case "success": return c.success
    case "warning": return c.warning
    case "danger": return c.danger
    default: return c.text
  }
}

export function Screen({ children, scroll = true, padded = true, fab, dock, ...rest }: ScreenProps) {
  const t = useTheme()
  const k = useTokens()
  const insets = useSafeAreaInsets()
  const [dockHeight, setDockHeight] = React.useState(0)
  // How far the screen's bottom edge sits above the window's: the tab bar when the content stops where it starts, 0 when the content runs under it.
  const rootRef = React.useRef<React.ComponentRef<typeof View>>(null)
  const { height: windowHeight } = useWindowDimensions()
  const [below, setBelow] = React.useState(0)
  const measureBelow = () => rootRef.current?.measureInWindow((_x, y, _w, h) => setBelow(Math.max(0, windowHeight - (y + h))))
  const fontsReady = useFontsReady()
  const base = padded ? t.spacing.lg : 0
  // The dock clears the tab bar by the inset the screen shares with it, wherever the platform puts the bar: some end the content above it (nothing to add), some run the content under it (the whole inset).
  // minHeight on the dock: a component that still positions itself absolutely has no height in flow, and would sit outside its parent where touches never reach it.
  // Room under the content for the dock and the floating action, so the last row stays reachable.
  const dockSpace = dock ? dockHeight + t.spacing.sm : 0
  const style = { paddingTop: base + insets.top, paddingBottom: base + insets.bottom + (fab ? 88 : 0) + dockSpace, paddingHorizontal: base, gap: t.spacing.lg }
  // Hold the content back until the app's fonts are in, so no text flashes in the system font.
  if (!fontsReady) return <View style={{ flex: 1, backgroundColor: t.colors.background }} />
  const body = scroll ? (
    <ScrollView {...rest} style={{ flex: 1, backgroundColor: t.colors.background }} contentContainerStyle={style}>
      {children}
    </ScrollView>
  ) : (
    <View {...rest} style={[{ flex: 1, backgroundColor: t.colors.background }, style]}>{children}</View>
  )
  if (!fab && !dock) return body
  return (
    <View ref={rootRef} onLayout={measureBelow} style={{ flex: 1 }}>
      {body}
      {dock ? (
        <View onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: t.spacing.lg, right: t.spacing.lg, bottom: t.spacing.sm + Math.max(0, insets.bottom - below), minHeight: 64 }}>
          {dock}
        </View>
      ) : null}
      {fab ? (
        <PressableScale
          onPress={fab.onPress}
          accessibilityLabel={fab.label}
          style={{ position: "absolute", right: t.spacing.lg, bottom: t.spacing.lg + insets.bottom + dockSpace, minWidth: 56, height: 56, paddingHorizontal: fab.text ? t.spacing.xl : 0, borderRadius: t.radius.pill, backgroundColor: t.colors.primary, boxShadow: k.shadow.lg, flexDirection: "row", gap: t.spacing.sm, alignItems: "center", justifyContent: "center" }}
        >
          <Ionicons name={fab.icon} size={24} color={t.colors.onPrimary} />
          {fab.text ? <RNText style={[TYPE.body, { color: t.colors.onPrimary, ...weight("body", "600") }]}>{fab.text}</RNText> : null}
        </PressableScale>
      ) : null}
    </View>
  )
}

const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const

export function Stack({ children, gap = "md", align = "stretch", ...rest }: StackProps) {
  const t = useTheme()
  return <View {...rest} style={{ gap: t.spacing[gap], alignItems: ALIGN[align] }}>{children}</View>
}

export function Row({ children, gap = "md", align = "center", justify = "start", wrap = false, ...rest }: RowProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ flexDirection: "row", gap: t.spacing[gap], alignItems: ALIGN[align], justifyContent: JUSTIFY[justify], flexWrap: wrap ? "wrap" : "nowrap" }}>
      {children}
    </View>
  )
}

export function Text({ children, variant = "body", tone, align = "left", numberOfLines, ...rest }: TextProps) {
  const t = useTheme()
  const color = toneColor(tone ?? (variant === "caption" ? "muted" : "default"), t.colors)
  return <RNText {...rest} numberOfLines={numberOfLines} style={[TYPE[variant], { color, textAlign: align }]}>{children}</RNText>
}

export function Card({ children, onPress, padding = "lg", variant = "elevated", ...rest }: CardProps) {
  const t = useTheme()
  const k = useTokens()
  // A shadow is invisible on a dark surface, so an elevated card keeps a hairline there.
  const look =
    variant === "tinted"
      ? { backgroundColor: t.colors.primarySoft }
      : variant === "outlined" || t.dark
        ? { backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }
        : { backgroundColor: t.colors.surface, boxShadow: k.shadow.md }
  const style = { ...look, borderRadius: t.radius.lg, padding: t.spacing[padding], gap: t.spacing.sm }
  if (onPress) return <PressableScale {...rest} haptic={false} onPress={onPress} style={style}>{children}</PressableScale>
  return <View {...rest} style={style}>{children}</View>
}

export function Glass({ children, padding = "sm", radius = "lg", ...rest }: GlassProps) {
  const t = useTheme()
  const k = useTokens()
  const base = { borderRadius: t.radius[radius], padding: t.spacing[padding], overflow: "hidden", boxShadow: k.shadow.lg } as const
  if (isLiquidGlassAvailable()) return <GlassView {...rest} style={base}>{children}</GlassView>
  return <View {...rest} style={{ ...base, backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }}>{children}</View>
}

export function Button({ label, onPress, variant = "primary", icon, disabled = false, fullWidth = false, ...rest }: ButtonProps) {
  const t = useTheme()
  const bg = variant === "primary" ? t.colors.primary : variant === "danger" ? t.colors.danger : variant === "secondary" ? t.colors.surface : "transparent"
  const fg = variant === "primary" || variant === "danger" ? t.colors.onPrimary : t.colors.primary
  return (
    <PressableScale
      {...rest}
      haptic={false}
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={{
        backgroundColor: bg,
        borderRadius: t.radius.lg,
        minHeight: 52,
        paddingHorizontal: t.spacing.xl,
        borderWidth: variant === "secondary" ? 1 : 0,
        borderColor: t.colors.border,
        flexDirection: "row",
        gap: t.spacing.sm,
        alignItems: "center",
        justifyContent: "center",
        alignSelf: fullWidth ? "stretch" : "flex-start",
      }}
    >
      {icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <RNText style={[TYPE.body, { color: fg, ...weight("body", "600") }]}>{label}</RNText>
    </PressableScale>
  )
}

export function IconButton({ icon, onPress, label, tone = "primary", ...rest }: IconButtonProps) {
  const t = useTheme()
  return (
    <Pressable {...rest} accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ width: 44, height: 44, alignItems: "center", justifyContent: "center", borderRadius: t.radius.pill }}>
      <Ionicons name={icon} size={22} color={toneColor(tone, t.colors)} />
    </Pressable>
  )
}

export function ListItem({ title, subtitle, leading, trailing, onPress, ...rest }: ListItemProps) {
  const t = useTheme()
  const body = (
    <>
      {leading}
      <View style={{ flex: 1, gap: 2 }}>
        <RNText style={[TYPE.body, { color: t.colors.text, ...weight("body", "500") }]}>{title}</RNText>
        {subtitle ? <RNText style={[TYPE.callout, { color: t.colors.textMuted }]}>{subtitle}</RNText> : null}
      </View>
      {trailing ?? (onPress ? <Ionicons name="chevron-forward" size={20} color={t.colors.textMuted} /> : null)}
    </>
  )
  const style = { flexDirection: "row" as const, alignItems: "center" as const, gap: t.spacing.md, paddingVertical: t.spacing.md, minHeight: 56, borderBottomWidth: 1, borderColor: t.colors.border }
  if (onPress) return <Pressable {...rest} accessibilityRole="button" onPress={onPress} style={style}>{body}</Pressable>
  return <View {...rest} style={style}>{body}</View>
}

export function Stat({ label, value, caption, size = "sm", tone, ...rest }: StatProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ gap: 2 }}>
      <RNText style={[TYPE.label, { color: t.colors.textMuted }]}>{label}</RNText>
      <RNText style={[size === "lg" ? TYPE.largeTitle : TYPE.heading, { color: toneColor(tone, t.colors), fontVariant: ["tabular-nums"] }]}>{String(value)}</RNText>
      {caption ? <RNText style={[TYPE.caption, { color: t.colors.textMuted }]}>{caption}</RNText> : null}
    </View>
  )
}

// The fill slides in with translateX over the measured track width rather
// than animating its width, so it never re-runs layout per frame.
export function ProgressBar({ value, tone = "primary", ...rest }: ProgressBarProps) {
  const t = useTheme()
  const m = useMotion()
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  const [width, setWidth] = React.useState(0)
  const p = useSharedValue(m.reduced ? pct : 0)
  React.useEffect(() => {
    p.set(m.reduced ? pct : withSpring(pct, m.spring))
  }, [p, pct, m.reduced, m.spring])
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (Math.min(1, p.get()) - 1) * width }] }), [p, width])
  return (
    <View {...rest} accessibilityRole="progressbar" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={{ height: 8, borderRadius: t.radius.pill, backgroundColor: t.colors.border, overflow: "hidden" }}>
      <Animated.View style={[{ height: 8, borderRadius: t.radius.pill, backgroundColor: toneColor(tone, t.colors), opacity: width ? 1 : 0 }, fill]} />
    </View>
  )
}

export function TextField({ label, value, onChangeText, placeholder, keyboard = "default", multiline = false, ...rest }: TextFieldProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ gap: t.spacing.xs }}>
      <RNText style={[TYPE.label, { color: t.colors.text }]}>{label}</RNText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        multiline={multiline}
        keyboardType={keyboard === "number" ? "numeric" : keyboard === "email" ? "email-address" : "default"}
        placeholderTextColor={t.colors.textMuted}
        style={[TYPE.body, { borderWidth: 1, borderColor: t.colors.border, borderRadius: t.radius.lg, paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md, color: t.colors.text, backgroundColor: t.colors.surface, minHeight: multiline ? 112 : 52 }]}
      />
    </View>
  )
}

export function Toggle({ label, value, onValueChange, description, ...rest }: ToggleProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ flexDirection: "row", alignItems: "center", gap: t.spacing.md }}>
      <View style={{ flex: 1 }}>
        <RNText style={[TYPE.body, { color: t.colors.text }]}>{label}</RNText>
        {description ? <RNText style={[TYPE.caption, { color: t.colors.textMuted }]}>{description}</RNText> : null}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onValueChange} trackColor={{ false: t.colors.border, true: t.colors.primary }} thumbColor="#fff" />
    </View>
  )
}

export function EmptyState({ title, message, icon = "star-outline", action, ...rest }: EmptyStateProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ alignItems: "center", gap: t.spacing.sm, paddingVertical: t.spacing.xxl }}>
      <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: t.colors.primarySoft, alignItems: "center", justifyContent: "center", marginBottom: t.spacing.sm }}>
        <Ionicons name={icon} size={32} color={t.colors.primary} />
      </View>
      <RNText style={[TYPE.heading, { color: t.colors.text }]}>{title}</RNText>
      {message ? <RNText style={[TYPE.callout, { color: t.colors.textMuted, textAlign: "center" }]}>{message}</RNText> : null}
      {action ? <Button label={action.label} onPress={action.onPress} /> : null}
    </View>
  )
}

export function Badge({ label, tone = "primary", ...rest }: BadgeProps) {
  const t = useTheme()
  const c = toneColor(tone, t.colors)
  return (
    <View {...rest} style={{ borderRadius: t.radius.pill, backgroundColor: tone === "primary" ? t.colors.primarySoft : t.colors.surfaceAlt, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xxs + 2, alignSelf: "flex-start" }}>
      <RNText style={[TYPE.label, { color: c }]}>{label}</RNText>
    </View>
  )
}

export function Icon({ name, size = 20, tone, ...rest }: IconProps) {
  const t = useTheme()
  return <Ionicons {...rest} name={name} size={size} color={toneColor(tone, t.colors)} />
}

export function Section({ title, children, action, ...rest }: SectionProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ gap: t.spacing.sm }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <RNText style={[TYPE.heading, { color: t.colors.text }]}>{title}</RNText>
        {action ? <Button label={action.label} onPress={action.onPress} variant="ghost" /> : null}
      </View>
      {children}
    </View>
  )
}

export function Divider({ ...rest }: DividerProps) {
  const t = useTheme()
  return <View {...rest} style={{ height: 1, backgroundColor: t.colors.border }} />
}
`
