// Design tokens for the component kit, as a platform source file ("kit/tokens.ts").
// They live next to the kit rather than in @/theme so a project built before
// they existed picks them up from the same kit resync (platform-kits.ts) with
// no theme change, and so the preview and the device run the identical code.

export const TOKENS_PATH = "kit/tokens.ts"

export const TOKENS_SOURCE = `// Platform module: design tokens derived from the active theme. Import, never rewrite.
import * as React from "react"
import { Platform, StyleSheet, useWindowDimensions, type StyleProp, type TextStyle, type ViewStyle } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import * as Font from "expo-font"
import { useTheme, type Theme } from "@/theme"
import { FONT_FACES, FONT_FAMILY } from "@/fonts"
import { STYLE } from "./style"
import "./net"

// #region props
export type TypeStyle = { fontSize: number; lineHeight: number; fontWeight?: "400" | "500" | "600" | "700"; fontFamily?: string; letterSpacing?: number; includeFontPadding?: boolean }
export type Gradient = readonly [string, string]
/** Design tokens for the active theme, from useTokens() in "@/kit". type: the type scale, spread into a text style (style={t.type.heading}). shadow: layered boxShadow strings, e.g. boxShadow: t.shadow.md (hairline borders read better than shadows in dark themes, so shadows are softer there). gradients: LinearGradient colors; "primary" for a branded hero or button, "soft" for the empty tile where a photo would go (a gentle tint of the primary color; put an Icon on it),  "scrim" (clear to dark) over a photo so text on it stays readable. */
export type Tokens = {
  type: Record<"largeTitle" | "title" | "heading" | "body" | "callout" | "caption" | "label", TypeStyle>
  shadow: Record<"sm" | "md" | "lg", string>
  gradients: Record<"primary" | "soft" | "scrim", Gradient>
  /** The text or icon color for a surface filled with a color that comes from data or your own hex (a category color, a tag swatch, a user's pick): white on a dark or mid-tone fill, near-black on a light one. Never hard-code white or black text on such a fill: style={{ color: t.onColor(item.color) }}. A surface filled with a theme color takes tone="onPrimary" instead. */
  onColor: (background: string) => string
}
/** The phone's size, from useLayout() in "@/kit". Size from it, never from a fixed width: width and height are the window's; size is "compact" under 360pt wide, "regular" up to 413, "large" from 414; contentWidth is what a screen's content can fill (the screen margins already taken off, capped at the 480pt a tablet centres its content at); columns(minTile) is how many tiles at least minTile wide fit side by side in contentWidth (at least 1), for a grid you build by hand; margin is the screen margin on this phone (16, 20 or 24), which a full-bleed row pads itself with when its screen has padded={false}. */
export type Layout = { width: number; height: number; size: "compact" | "regular" | "large"; contentWidth: number; columns: (minTile: number, gap?: number) => number; margin: number }
/** A corner radius: one of the theme's (sm, md, lg, xl, pill) or a number of points. */
export type Radius = keyof Theme["radius"] | number
export type TypeSpec = { size: number; lineHeight: number; weight: "400" | "500" | "600" | "700"; letterSpacing?: number }
/** The app's look, in "kit/style.ts". type: the scale useTokens().type and <Text variant> read. radius: the corner of each control and surface. height: the minimum height of each control (at least 44). toast: the message shown after saving, changing or deleting; optional, as older apps' files have none. */
export type AppStyle = {
  type: Record<"largeTitle" | "title" | "heading" | "body" | "callout" | "caption" | "label", TypeSpec>
  radius: Record<"button" | "card" | "field" | "chip" | "search", Radius>
  height: Record<"button" | "field" | "chip" | "search", number>
  toast?: { position?: "top" | "bottom"; variant?: "card" | "pill" | "solid"; icon?: boolean }
}
// #endregion props

export const cornerOf = (t: Theme, radius: Radius) => (typeof radius === "number" ? radius : t.radius[radius])

/** The screen margin the enclosing Screen or ListScreen pads its content with: what an edge-to-edge piece (a Hero, a carousel) reaches out past, so the screen itself always stays padded. */
export const ScreenMarginContext = React.createContext(0)

/** The top padding the enclosing Screen or ListScreen puts above its content (the status-bar inset and the margin): a Hero that is the first thing on the screen reaches up through it, to the top edge of the phone. */
export const ScreenTopContext = React.createContext(0)

// Wider windows (a tablet) keep their content at phone width, centred.
export const MAX_CONTENT_WIDTH = 480

/** How many tiles at least minTile wide fit in width with gap between them (at least 1). */
export function fitColumns(width: number, minTile: number, gap: number) {
  return Math.max(1, Math.floor((width + gap) / (minTile + gap)))
}

/** The screen margin for this phone: 16 on a compact phone, 20 on a regular one, 24 on a large one. A wider phone gets more air at the edge, not bigger text or controls (points are already the same physical size on every phone). */
export function useScreenMargin(): number {
  const t = useTheme()
  const { width } = useWindowDimensions()
  return width < 360 ? t.spacing.lg : width < 414 ? t.spacing.lg + t.spacing.xs : t.spacing.xl
}

export function useLayout(): Layout {
  const { width, height } = useWindowDimensions()
  const inset = React.useContext(ScreenMarginContext)
  const margin = useScreenMargin()
  return React.useMemo(() => {
    const contentWidth = Math.min(width, MAX_CONTENT_WIDTH) - 2 * inset
    return {
      width,
      height,
      size: width < 360 ? "compact" : width < 414 ? "regular" : "large",
      contentWidth,
      columns: (minTile, gap = 12) => fitColumns(contentWidth, minTile, gap),
      margin,
    }
  }, [width, height, inset, margin])
}

// Text grows with the phone's font size setting, but a title is capped sooner than body text: a huge setting must not push a heading off its card.
export const fontScaleCap = (variant: keyof Tokens["type"]) => (variant === "largeTitle" || variant === "title" ? 1.3 : 1.6)

type Role = "heading" | "body"
type Weight = "400" | "500" | "600" | "700"

// The app's font for a role at a weight. A custom face is one family per weight (Android
// ignores fontWeight on a custom family), so a face replaces fontWeight instead of adding to it.
export function weight(role: Role, w: Weight): Pick<TypeStyle, "fontFamily" | "fontWeight"> {
  const family = FONT_FAMILY[role]?.[w]
  return family ? { fontFamily: family } : { fontWeight: w }
}

/** What the person set by hand on a kit component, in the canvas. Not part of the props above: screens are written with the component's own variants, which follow the theme. */
export type Styled = { style?: StyleProp<TextStyle> }

const TEXT_KEYS = ["color", "fontSize", "fontWeight", "fontStyle", "textAlign", "lineHeight", "letterSpacing", "textDecorationLine"] as const

/** That style as the part for the component's words and the part for its box. */
export function own(style: Styled["style"], role: Role = "body"): { box: ViewStyle; text: TextStyle & { color?: string } } {
  const { shadowColor, shadowOffset, shadowOpacity, shadowRadius, elevation: _elevation, ...rest } = StyleSheet.flatten(style) ?? {}
  const box: Record<string, unknown> = rest
  const text: Record<string, unknown> = {}
  for (const k of TEXT_KEYS) {
    if (box[k] !== undefined) text[k] = box[k]
    delete box[k]
  }
  // A component's text has a line height of its own, which bigger words would be cut off by.
  if (typeof text.fontSize === "number" && text.lineHeight === undefined) text.lineHeight = Math.ceil(text.fontSize * 1.3)
  if (text.fontWeight !== undefined) {
    const w = String(text.fontWeight) as Weight
    delete text.fontWeight
    Object.assign(text, weight(role, w))
  }
  // The kit draws its shadows with boxShadow: a second kind would be added to that one instead of replacing it.
  if (shadowOpacity !== undefined) {
    const { width = 0, height = 0 } = shadowOffset ?? {}
    const color = shadowColor === undefined || shadowColor === "#000" ? "rgba(0,0,0," + String(shadowOpacity) + ")" : shadowOpacity ? String(shadowColor) : "rgba(0,0,0,0)"
    box.boxShadow = width + "px " + height + "px " + (shadowRadius ?? 0) + "px " + color
  }
  return { box, text }
}

// Android cuts text off at its line height, so under a tight heading the tail of a "g" lost its end. This is the least that
// shows it whole; it holds on iOS too, so a heading takes the same room on every phone and in the preview.
const MIN_HEADING_LINE = 1.25

// includeFontPadding off: Android adds the font's own ascent/descent padding by default, which pushes text off-centre in a fixed-height button or row; iOS never does.
const style = (role: Role, { size, lineHeight, weight: w, letterSpacing }: TypeSpec): TypeStyle => ({
  fontSize: size,
  lineHeight: role === "heading" ? Math.max(lineHeight, Math.ceil(size * MIN_HEADING_LINE)) : lineHeight,
  includeFontPadding: false,
  ...(letterSpacing === undefined ? {} : { letterSpacing }),
  ...weight(role, w),
})

// Titles and headings use the app's heading face, everything else its body face.
export const TYPE: Tokens["type"] = {
  largeTitle: style("heading", STYLE.type.largeTitle),
  title: style("heading", STYLE.type.title),
  heading: style("heading", STYLE.type.heading),
  body: style("body", STYLE.type.body),
  callout: style("body", STYLE.type.callout),
  caption: style("body", STYLE.type.caption),
  label: style("body", STYLE.type.label),
}

let loading: Promise<void> | undefined

/** True once the app's fonts are usable (at once when it has none, or they're already loaded). Screen holds its content back until then so text never flashes in the wrong font. */
export function useFontsReady(): boolean {
  const names = Object.keys(FONT_FACES)
  const [ready, setReady] = React.useState(() => names.every((n) => Font.isLoaded(n)))
  React.useEffect(() => {
    if (ready) return
    let live = true
    loading ??= Font.loadAsync(FONT_FACES).catch(() => {})
    void loading.then(() => live && setReady(true))
    return () => {
      live = false
    }
  }, [ready])
  return ready
}

const SHADOWS = {
  light: { sm: "0 1px 2px rgba(16,24,40,0.06)", md: "0 8px 24px -10px rgba(16,24,40,0.16)", lg: "0 24px 48px -16px rgba(16,24,40,0.24)" },
  dark: { sm: "0 1px 2px rgba(0,0,0,0.4)", md: "0 8px 24px -8px rgba(0,0,0,0.6)", lg: "0 20px 44px -12px rgba(0,0,0,0.7)" },
}

// Mixes b into a by t (0..1); falls back to a for anything that isn't a #rrggbb color.
function mix(a: string, b: string, t: number) {
  if (!/^#[0-9a-f]{6}$/i.test(a) || !/^#[0-9a-f]{6}$/i.test(b)) return a
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (shift: number) => Math.round(((pa >> shift) & 255) + (((pb >> shift) & 255) - ((pa >> shift) & 255)) * t)
  return "#" + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, "0")).join("")
}

function luminance(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [16, 8, 0].map((s) => {
    const v = ((n >> s) & 255) / 255
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// White whenever it reaches 2.5:1 (bold labels), as the theme's own onPrimary does (ON_FILL_MIN in shared/app-runtime/theme.ts); anything that isn't #rrggbb gets the theme's text color.
function onColor(background: string, fallback: string) {
  if (!/^#[0-9a-f]{6}$/i.test(background)) return fallback
  return 1.05 / (luminance(background) + 0.05) >= 2.5 ? "#ffffff" : "#111111"
}

const cache = new WeakMap<object, Tokens>()

export function useTokens(): Tokens {
  const t = useTheme()
  let tokens = cache.get(t)
  if (!tokens) {
    const c = t.colors
    tokens = {
      type: TYPE,
      shadow: t.dark ? SHADOWS.dark : SHADOWS.light,
      gradients: {
        // The same hue, deeper (or lighter under dark text): blending in the accent turns a brand color muddy.
        primary: [c.primary, mix(c.primary, onColor(c.primary, c.text) === "#ffffff" ? "#000000" : "#ffffff", 0.3)],
        soft: [c.primarySoft, mix(c.primarySoft, c.primary, 0.3)],
        scrim: ["rgba(0,0,0,0)", "rgba(0,0,0,0.7)"],
      },
      onColor: (background) => onColor(background, c.text),
    }
    cache.set(t, tokens)
  }
  return tokens
}

/** How far to add to a \`measureInWindow\` y to get the y from the top of the screen. React Native on Android measures from below the status bar (its window height leaves out both bars), iOS from the screen's top: found on an emulator, a view placed at 100 measured 76 under a 24 status bar. */
export function useWindowTop() {
  const { top } = useSafeAreaInsets()
  return Platform.OS === "android" ? top : 0
}
`
