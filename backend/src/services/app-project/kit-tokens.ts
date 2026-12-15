// Design tokens for the component kit, as a platform source file ("kit/tokens.ts").
// They live next to the kit rather than in @/theme so a project built before
// they existed picks them up from the same kit resync (platform-kits.ts) with
// no theme change, and so the preview and the device run the identical code.

export const TOKENS_PATH = "kit/tokens.ts"

export const TOKENS_SOURCE = `// Platform module: design tokens derived from the active theme. Import, never rewrite.
import * as React from "react"
import { useWindowDimensions } from "react-native"
import * as Font from "expo-font"
import { useTheme } from "@/theme"
import { FONT_FACES, FONT_FAMILY } from "@/fonts"

// #region props
export type TypeStyle = { fontSize: number; lineHeight: number; fontWeight?: "400" | "500" | "600" | "700"; fontFamily?: string; letterSpacing?: number }
export type Gradient = readonly [string, string]
/** Design tokens for the active theme, from useTokens() in "@/kit". type: the type scale, spread into a text style (style={t.type.heading}). shadow: layered boxShadow strings, e.g. boxShadow: t.shadow.md (hairline borders read better than shadows in dark themes, so shadows are softer there). gradients: LinearGradient colors; "primary" for a branded hero or button, "soft" for the empty tile where a photo would go (a gentle tint of the primary color; put an Icon on it),  "scrim" (clear to dark) over a photo so text on it stays readable. */
export type Tokens = {
  type: Record<"largeTitle" | "title" | "heading" | "body" | "callout" | "caption" | "label", TypeStyle>
  shadow: Record<"sm" | "md" | "lg", string>
  gradients: Record<"primary" | "soft" | "scrim", Gradient>
  /** The text or icon color for a surface filled with a color that comes from data or your own hex (a category color, a tag swatch, a user's pick): white on a dark or mid-tone fill, near-black on a light one. Never hard-code white or black text on such a fill: style={{ color: t.onColor(item.color) }}. A surface filled with a theme color takes tone="onPrimary" instead. */
  onColor: (background: string) => string
}
/** The phone's size, from useLayout() in "@/kit". Size from it, never from a fixed width: width and height are the window's; size is "compact" under 360pt wide, "regular" up to 413, "large" from 414; contentWidth is what a screen's content can fill (the screen margins already taken off, capped at the 480pt a tablet centres its content at); columns(minTile) is how many tiles at least minTile wide fit side by side in contentWidth (at least 1), for a grid you build by hand. */
export type Layout = { width: number; height: number; size: "compact" | "regular" | "large"; contentWidth: number; columns: (minTile: number, gap?: number) => number }
// #endregion props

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

export function useLayout(): Layout {
  const { width, height } = useWindowDimensions()
  const margin = React.useContext(ScreenMarginContext)
  return React.useMemo(() => {
    const contentWidth = Math.min(width, MAX_CONTENT_WIDTH) - 2 * margin
    return {
      width,
      height,
      size: width < 360 ? "compact" : width < 414 ? "regular" : "large",
      contentWidth,
      columns: (minTile, gap = 12) => fitColumns(contentWidth, minTile, gap),
    }
  }, [width, height, margin])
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

const style = (role: Role, w: Weight, fontSize: number, lineHeight: number, letterSpacing?: number): TypeStyle => ({
  fontSize,
  lineHeight,
  ...(letterSpacing === undefined ? {} : { letterSpacing }),
  ...weight(role, w),
})

export const TYPE: Tokens["type"] = {
  largeTitle: style("heading", "700", 34, 41, -0.6),
  title: style("heading", "700", 28, 34, -0.4),
  heading: style("heading", "600", 20, 26, -0.2),
  body: style("body", "400", 17, 24),
  callout: style("body", "400", 15, 21),
  caption: style("body", "400", 13, 18),
  label: style("body", "600", 13, 18),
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

// White whenever it reaches 3:1 (bold labels), as the theme's own onPrimary does; anything that isn't #rrggbb gets the theme's text color.
function onColor(background: string, fallback: string) {
  if (!/^#[0-9a-f]{6}$/i.test(background)) return fallback
  return 1.05 / (luminance(background) + 0.05) >= 3 ? "#ffffff" : "#111111"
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
        primary: [c.primary, mix(c.primary, c.accent, 0.45)],
        soft: [c.primarySoft, mix(c.primarySoft, c.primary, 0.3)],
        scrim: ["rgba(0,0,0,0)", "rgba(0,0,0,0.7)"],
      },
      onColor: (background) => onColor(background, c.text),
    }
    cache.set(t, tokens)
  }
  return tokens
}
`
