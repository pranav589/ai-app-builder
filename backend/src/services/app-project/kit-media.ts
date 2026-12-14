// Image-led primitives for the component kit ("kit/media.tsx"): the pieces that
// make a screen read as a premium consumer app (hero headers, photo cards,
// filter chips, a sticky call-to-action) instead of a stack of bordered boxes.
// Re-exported from "@/kit", so screens import them from there.

export const MEDIA_PATH = "kit/media.tsx"

export const MEDIA_SOURCE = `// Platform module: image-led kit components. Import from "@/kit", never rewrite.
import * as React from "react"
import { ScrollView, Text as RNText, View, type StyleProp, type ViewStyle } from "react-native"
import { Image } from "expo-image"
import { LinearGradient } from "expo-linear-gradient"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import { Ionicons } from "@expo/vector-icons"
import { useTheme } from "@/theme"
import { PressableScale } from "@/motion"
import { TYPE, useTokens, weight } from "./tokens"

type IconName = React.ComponentProps<typeof Ionicons>["name"]

// #region props
/** Header block with a photo (or a theme gradient when image is empty), a dark scrim and the title over it. onBack adds a back button on a white circle in its top-left corner, readable on any photo: a stack screen's Hero always sets it, instead of a separate back IconButton. Pass image={record.photo}; children render under the title (a Badge row, a price). rounded={false} for an edge-to-edge hero: it reaches the screen edges by itself inside the padded Screen. */
export type HeroProps = { title: string; subtitle?: string; image?: string; height?: number; rounded?: boolean; onPress?: () => void; onBack?: () => void; children?: React.ReactNode }
/** Photo-first card for listings, places, products, recipes: image on top (4:3), title, one muted line, optional trailing meta (a Rating or PriceTag). Heart button when onToggleFavorite is set; badge is a small label over the photo's top-left, overlay a bolder one at its bottom-left (the price: overlay="$340"). With no image it shows a tinted tile with the icon, so never hand-build a photo card or its empty state. No border, no box: the photo is the card. */
export type MediaCardProps = { title: string; subtitle?: string; image?: string; icon?: IconName; badge?: string; overlay?: string; meta?: React.ReactNode; favorite?: boolean; onToggleFavorite?: () => void; onPress?: () => void; width?: number; aspectRatio?: number }
/** A photo that fills the box its style gives it (a width and height, or flex or aspectRatio, plus a borderRadius). Shows the theme gradient and the icon while uri is empty, still loading or failed, then fades the photo in. A photo the app is still waiting for retries by itself, so it can appear after the screen opens. Use it for any record's photo; never hand-build an Image with your own empty state. */
export type PhotoProps = { uri?: string; icon?: IconName; style?: StyleProp<ViewStyle> }
/** A pill for filters and categories. selected fills it with the primary color. */
export type ChipProps = { label: string; selected?: boolean; icon?: IconName; onPress?: () => void }
/** A horizontal scroller for ChipRow-style filters or a carousel of MediaCards (give each card a width, e.g. 240). It reaches the screen edges by itself and its first card lines up with the content. */
export type HScrollProps = { children?: React.ReactNode; gap?: keyof ReturnType<typeof useTheme>["spacing"] }
/** A round avatar: the photo when uri is set, else the name's initials on a soft primary tile. */
export type AvatarProps = { name: string; uri?: string; size?: number }
/** Overlapping round avatars with a ring so they stay separate, then "+N" when there are more than max (default 4): a group's members. Do not hand-build overlapping avatars. */
export type AvatarStackProps = { people: { name: string; uri?: string }[]; size?: number; max?: number }
/** A star and a number, e.g. 4.8 (120). */
export type RatingProps = { value: number; count?: number }
/** A bold amount with a muted unit: <PriceTag amount={129} prefix="$" unit="night" />. */
export type PriceTagProps = { amount: number | string; prefix?: string; unit?: string }
/** A bottom action bar with one primary button and an optional left block (a PriceTag, a total). Pass it as the Screen's footer: <Screen footer={<StickyCTA .../>}>. */
export type StickyCTAProps = { label: string; onPress: () => void; disabled?: boolean; leading?: React.ReactNode }
/** The headline number of a home screen (a streak, a balance, today's total) as a full-width gradient hero: a small label, the value very large (it shrinks to fit the card, so a long amount stays on one line), an optional caption, an optional icon beside the label, and an optional row of up to 7 day dots (oldest first, true = done, with a check). Pass icon only when it fits the number ("flame" for a streak, never for a balance), and days only when the number counts daily completions (a streak, a habit): a balance or a total has no day dots. Use it instead of building a number card by hand; it never needs a photo. onPress makes it tappable. */
export type StatHeroProps = { value: string | number; label: string; caption?: string; icon?: IconName; days?: boolean[]; onPress?: () => void }
// #endregion props

const WHITE = "#fff"
const GLASS = "rgba(255,255,255,0.92)"

// Photos still being generated live under this path and 404 until their file is uploaded.
const GENERATED_PHOTO = "/appforge/generated/"
const RETRY_SECONDS = [5, 10, 20, 40, 60, 60, 60]

/** The uri to show plus an onError that schedules the next try. A retry changes the query string: the CDN keeps a 404 it has already served for about half a minute, but a new URL is fetched fresh. */
function useRetryingUri(uri?: string) {
  const [state, setState] = React.useState({ uri, attempt: 0 })
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  React.useEffect(() => () => clearTimeout(timer.current), [])
  const attempt = state.uri === uri ? state.attempt : 0
  const shown = uri && attempt > 0 ? uri + (uri.includes("?") ? "&" : "?") + "r=" + attempt : uri
  const onError = () => {
    const delay = RETRY_SECONDS[attempt]
    if (!uri || !uri.includes(GENERATED_PHOTO) || delay === undefined) return
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState({ uri, attempt: attempt + 1 }), delay * 1000)
  }
  return { shown, onError }
}

function PhotoLayer({ uri }: { uri: string }) {
  const { shown, onError } = useRetryingUri(uri)
  return <Image source={{ uri: shown }} contentFit="cover" transition={200} onError={onError} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
}

// The gradient is always drawn under the photo: it is what shows while the photo loads, is being made, or fails.
function Backdrop({ image, icon, gradient }: { image?: string; icon?: IconName; gradient: readonly [string, string] }) {
  const t = useTheme()
  return (
    <>
      <LinearGradient colors={gradient} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center" }}>
        {icon ? <Ionicons name={icon} size={44} color={t.colors.primary} /> : null}
      </LinearGradient>
      {image ? <PhotoLayer uri={image} /> : null}
    </>
  )
}

export function Photo({ uri, icon = "image-outline", style, ...rest }: PhotoProps) {
  const t = useTheme()
  const k = useTokens()
  return (
    <View {...rest} style={[{ overflow: "hidden", backgroundColor: t.colors.surfaceAlt }, style]}>
      <Backdrop image={uri} icon={icon} gradient={k.gradients.soft} />
    </View>
  )
}

export function Hero({ title, subtitle, image, height = 280, rounded = true, onPress, onBack, children, ...rest }: HeroProps) {
  const t = useTheme()
  const k = useTokens()
  // Over a photo the text is white on a dark scrim; over the plain brand gradient it is the color made for the primary fill.
  const ink = image ? WHITE : t.colors.onPrimary
  const inkSoft = image ? "rgba(255,255,255,0.85)" : t.colors.onPrimary
  const margin = React.useContext(ScreenMarginContext)
  const box = { height, overflow: "hidden" as const, justifyContent: "flex-end" as const, borderRadius: rounded ? t.radius.xl : 0, marginHorizontal: rounded ? 0 : -margin }
  const content = (
    <>
      <Backdrop image={image} gradient={k.gradients.primary} />
      {image ? <LinearGradient colors={k.gradients.scrim} style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: "75%" }} /> : null}
      {onBack ? (
        <PressableScale onPress={onBack} accessibilityLabel="Back" style={{ position: "absolute", top: t.spacing.md, left: t.spacing.md, width: 44, height: 44, borderRadius: 22, backgroundColor: GLASS, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name="chevron-back" size={22} color="#111" />
        </PressableScale>
      ) : null}
      <View style={{ padding: t.spacing.lg, gap: t.spacing.xs }}>
        <RNText numberOfLines={2} style={[TYPE.title, { color: ink }]}>{title}</RNText>
        {subtitle ? <RNText numberOfLines={2} style={[TYPE.callout, { color: inkSoft }]}>{subtitle}</RNText> : null}
        {children}
      </View>
    </>
  )
  if (onPress) return <PressableScale {...rest} haptic={false} onPress={onPress} accessibilityLabel={title} style={box}>{content}</PressableScale>
  return <View {...rest} style={box}>{content}</View>
}

const STAT_MAX_SIZE = 76
const STAT_MIN_SIZE = 32
// A tabular numeral is about this many font sizes wide, with the sign and separators included.
const STAT_GLYPH_EM = 0.62

export function StatHero({ value, label, caption, icon, days, onPress, ...rest }: StatHeroProps) {
  const t = useTheme()
  const k = useTokens()
  const ink = t.colors.onPrimary
  const text = String(value)
  // The number takes the width of the card; sizing it from that keeps "$2958.02" on one line on any screen.
  const [room, setRoom] = React.useState(0)
  const size = room ? Math.max(STAT_MIN_SIZE, Math.min(STAT_MAX_SIZE, Math.floor(room / (text.length * STAT_GLYPH_EM)))) : STAT_MAX_SIZE
  const box = { overflow: "hidden" as const, borderRadius: t.radius.xl, padding: t.spacing.xl, gap: t.spacing.sm }
  const content = (
    <>
      <LinearGradient colors={k.gradients.primary} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: t.spacing.xs }}>
        {icon ? <Ionicons name={icon} size={18} color={ink} /> : null}
        <RNText style={[TYPE.label, { color: ink, opacity: 0.9 }]}>{label}</RNText>
      </View>
      <RNText
        numberOfLines={1}
        onLayout={(e) => setRoom(e.nativeEvent.layout.width)}
        style={[TYPE.largeTitle, { color: ink, fontSize: size, lineHeight: Math.round(size * 1.1), letterSpacing: -size / 38, fontVariant: ["tabular-nums"] }]}
      >
        {text}
      </RNText>
      {caption ? <RNText style={[TYPE.callout, { color: ink, opacity: 0.9 }]}>{caption}</RNText> : null}
      {days ? (
        <View style={{ flexDirection: "row", gap: t.spacing.sm, marginTop: t.spacing.sm }}>
          {days.slice(-7).map((done, i) => (
            <View key={i} style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: done ? ink : "rgba(255,255,255,0.22)" }}>
              {done ? <Ionicons name="checkmark" size={16} color={t.colors.primary} /> : null}
            </View>
          ))}
        </View>
      ) : null}
    </>
  )
  if (onPress) return <PressableScale {...rest} haptic={false} onPress={onPress} accessibilityLabel={label} style={box}>{content}</PressableScale>
  return <View {...rest} style={box}>{content}</View>
}

export function MediaCard({ title, subtitle, image, icon = "image-outline", badge, overlay, meta, favorite = false, onToggleFavorite, onPress, width, aspectRatio = 4 / 3, ...rest }: MediaCardProps) {
  const t = useTheme()
  const k = useTokens()
  return (
    <PressableScale {...rest} haptic={false} onPress={onPress} accessibilityLabel={title} style={{ width, gap: t.spacing.sm }}>
      <View style={{ aspectRatio, borderRadius: t.radius.xl, overflow: "hidden", backgroundColor: t.colors.surfaceAlt, boxShadow: k.shadow.sm }}>
        <Backdrop image={image} icon={icon} gradient={k.gradients.soft} />
        {badge ? (
          <View style={{ position: "absolute", top: t.spacing.md, left: t.spacing.md, backgroundColor: GLASS, borderRadius: t.radius.pill, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs }}>
            <RNText style={[TYPE.label, { color: "#111" }]}>{badge}</RNText>
          </View>
        ) : null}
        {overlay ? (
          <View style={{ position: "absolute", bottom: t.spacing.md, left: t.spacing.md, backgroundColor: t.colors.primary, borderRadius: t.radius.pill, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xs }}>
            <RNText style={[TYPE.body, { color: t.colors.onPrimary, ...weight("body", "700"), fontVariant: ["tabular-nums"] }]}>{overlay}</RNText>
          </View>
        ) : null}
        {onToggleFavorite ? (
          <PressableScale onPress={onToggleFavorite} accessibilityLabel={favorite ? "Remove from favorites" : "Add to favorites"} style={{ position: "absolute", top: t.spacing.sm, right: t.spacing.sm, width: 36, height: 36, borderRadius: 18, backgroundColor: GLASS, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name={favorite ? "heart" : "heart-outline"} size={20} color={favorite ? t.colors.danger : "#111"} />
          </PressableScale>
        ) : null}
      </View>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: t.spacing.sm }}>
        <View style={{ flex: 1, gap: 2 }}>
          <RNText numberOfLines={1} style={[TYPE.body, { color: t.colors.text, ...weight("body", "600") }]}>{title}</RNText>
          {subtitle ? <RNText numberOfLines={1} style={[TYPE.callout, { color: t.colors.textMuted }]}>{subtitle}</RNText> : null}
        </View>
        {meta}
      </View>
    </PressableScale>
  )
}

export function Chip({ label, selected = false, icon, onPress, ...rest }: ChipProps) {
  const t = useTheme()
  const fg = selected ? t.colors.onPrimary : t.colors.text
  return (
    <PressableScale
      {...rest}
      haptic={false}
      onPress={onPress}
      accessibilityLabel={label}
      style={{ flexDirection: "row", alignItems: "center", gap: t.spacing.xs, paddingHorizontal: t.spacing.md, minHeight: 40, borderRadius: t.radius.pill, backgroundColor: selected ? t.colors.primary : t.colors.surface, borderWidth: 1, borderColor: selected ? t.colors.primary : t.colors.border }}
    >
      {icon ? <Ionicons name={icon} size={16} color={fg} /> : null}
      <RNText style={[TYPE.callout, { color: fg, ...weight("body", "500") }]}>{label}</RNText>
    </PressableScale>
  )
}

export function HScroll({ children, gap = "md", ...rest }: HScrollProps) {
  const t = useTheme()
  const margin = React.useContext(ScreenMarginContext)
  // Scrolls edge to edge, but rests aligned with the screen's content.
  return (
    <ScrollView {...rest} horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -margin }} contentContainerStyle={{ gap: t.spacing[gap], paddingHorizontal: margin }}>
      {children}
    </ScrollView>
  )
}

export function Avatar({ name, uri, size = 40, ...rest }: AvatarProps) {
  const t = useTheme()
  const initials = name.trim().split(/\\s+/).slice(0, 2).map((w) => w.charAt(0).toUpperCase()).join("")
  return (
    <View {...rest} style={{ width: size, height: size, borderRadius: size / 2, overflow: "hidden", backgroundColor: t.colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
      {uri ? <Image source={{ uri }} contentFit="cover" transition={200} style={{ width: size, height: size }} /> : <RNText style={{ color: t.colors.primary, fontSize: size * 0.4, ...weight("body", "600") }}>{initials}</RNText>}
    </View>
  )
}

export function AvatarStack({ people, size = 36, max = 4, ...rest }: AvatarStackProps) {
  const t = useTheme()
  const shown = people.slice(0, max)
  const extra = people.length - shown.length
  const ring = { borderWidth: 2, borderColor: t.colors.surface, borderRadius: (size + 4) / 2 }
  return (
    <View {...rest} style={{ flexDirection: "row", alignItems: "center" }}>
      {shown.map((p, i) => (
        <View key={p.name + i} style={[ring, { marginLeft: i === 0 ? 0 : -Math.round(size * 0.3) }]}>
          <Avatar name={p.name} uri={p.uri} size={size} />
        </View>
      ))}
      {extra > 0 ? (
        <View style={[ring, { marginLeft: -Math.round(size * 0.3), backgroundColor: t.colors.surfaceAlt, width: size + 4, height: size + 4, alignItems: "center", justifyContent: "center" }]}>
          <RNText style={[TYPE.label, { color: t.colors.textMuted }]}>+{extra}</RNText>
        </View>
      ) : null}
    </View>
  )
}

export function Rating({ value, count, ...rest }: RatingProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
      <Ionicons name="star" size={13} color={t.colors.text} />
      <RNText style={[TYPE.callout, { color: t.colors.text, fontVariant: ["tabular-nums"] }]}>{value.toFixed(1)}</RNText>
      {count !== undefined ? <RNText style={[TYPE.callout, { color: t.colors.textMuted }]}>({count})</RNText> : null}
    </View>
  )
}

export function PriceTag({ amount, prefix = "", unit, ...rest }: PriceTagProps) {
  const t = useTheme()
  return (
    <View {...rest} style={{ flexDirection: "row", alignItems: "baseline", gap: 4 }}>
      <RNText style={[TYPE.body, { color: t.colors.text, ...weight("body", "700"), fontVariant: ["tabular-nums"] }]}>{prefix}{String(amount)}</RNText>
      {unit ? <RNText style={[TYPE.callout, { color: t.colors.textMuted }]}>{unit}</RNText> : null}
    </View>
  )
}

/** The screen margin the enclosing Screen or ListScreen pads its content with: what an edge-to-edge piece (a Hero, a carousel) reaches out past, so the screen itself always stays padded. */
export const ScreenMarginContext = React.createContext(0)

/** True inside a Screen's footer, which already draws the bar (surface, hairline, safe-area padding) around its content. */
export const FooterContext = React.createContext(false)

export function StickyCTA({ label, onPress, disabled = false, leading, ...rest }: StickyCTAProps) {
  const t = useTheme()
  const insets = useSafeAreaInsets()
  const inFooter = React.useContext(FooterContext)
  const bar = inFooter ? {} : { paddingHorizontal: t.spacing.lg, paddingTop: t.spacing.md, paddingBottom: t.spacing.md + insets.bottom, backgroundColor: t.colors.surface, borderTopWidth: 1, borderColor: t.colors.border }
  return (
    <View {...rest} style={{ flexDirection: "row", alignItems: "center", gap: t.spacing.lg, ...bar }}>
      {leading ? <View style={{ flexShrink: 1, flexGrow: 1 }}>{leading}</View> : null}
      {/* With a leading block the button takes the width of its label (capped so the block keeps room), never a half that wraps the label. */}
      <PressableScale haptic={false} accessibilityLabel={label} disabled={disabled} onPress={onPress} style={{ flexGrow: leading ? 0 : 1, flexShrink: 0, maxWidth: leading ? "70%" : undefined, minHeight: 52, borderRadius: t.radius.lg, backgroundColor: t.colors.primary, opacity: disabled ? 0.5 : 1, alignItems: "center", justifyContent: "center", paddingHorizontal: t.spacing.xl }}>
        <RNText numberOfLines={1} style={[TYPE.body, { color: t.colors.onPrimary, ...weight("body", "600") }]}>{label}</RNText>
      </PressableScale>
    </View>
  )
}
`
