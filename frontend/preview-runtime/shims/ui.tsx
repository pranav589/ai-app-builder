// Visual Expo / community packages, rebuilt on react-native-web for the preview.

import * as React from "react"
import * as RN from "react-native-web"
import glyphs from "react-native-vector-icons/glyphmaps/Ionicons.json"
import { previewIcon } from "@app/shared/app-project/icons"
import { config, onDevice, rpc } from "../bridge"

// The device draws its status bar and home indicator over the app.
// Changed in place on a device switch: the inset context's default and useSafeAreaFrame hand out these very objects.
export const INSETS = { ...config.device.insets, left: 0, right: 0 }
const FRAME = { x: 0, y: 0, width: config.device.width, height: config.device.height }

// ---------------------------------------------------------------- text

/**
 * The phone's own font, so the preview doesn't show the viewer's: San Francisco on an Apple computer and Inter (the
 * closest free face) elsewhere for iOS, Roboto for Android. The faces are @font-face rules in the frame
 * (previewSystemFontCss), weight by weight, so a 600 picks a real semibold like the phone does.
 */
let SYSTEM_FONT = ""
onDevice(() => {
  Object.assign(INSETS, config.device.insets)
  Object.assign(FRAME, { width: config.device.width, height: config.device.height })
  SYSTEM_FONT = config.platform === "ios" ? '-apple-system, "SF Pro Text", "PV Inter", system-ui, sans-serif' : '"PV Roboto", Roboto, sans-serif'
})

type TextScaling = { maxFontSizeMultiplier?: number | null; allowFontScaling?: boolean }

/** react-native-web does not follow the phone's font size setting, so the preview's large-text mode scales the text itself, up to the cap maxFontSizeMultiplier names, as a phone does. */
function scaledStyle(style: unknown, { maxFontSizeMultiplier, allowFontScaling = true }: TextScaling) {
  const scale = config.device.fontScale
  const flat = RN.StyleSheet.flatten(style as never) as { fontSize?: number; lineHeight?: number } | undefined
  const base = { fontFamily: SYSTEM_FONT }
  if (scale === 1 || !allowFontScaling || !flat?.fontSize) return [base, style]
  const by = Math.min(scale, maxFontSizeMultiplier || scale)
  return [base, style, { fontSize: flat.fontSize * by, ...(flat.lineHeight ? { lineHeight: flat.lineHeight * by } : {}) }]
}

export const ScaledText = React.forwardRef<unknown, React.ComponentProps<typeof RN.Text>>(function ScaledText({ style, maxFontSizeMultiplier, allowFontScaling, ...rest }, ref) {
  return <RN.Text {...rest} ref={ref as never} style={scaledStyle(style, { maxFontSizeMultiplier, allowFontScaling }) as never} />
})
// The name apps write in their JSX: element ids carry it (modules.ts makeJsx), and the inline editor finds the element by it.
ScaledText.displayName = "Text"

/** Typed text follows the font and the text size like any other text, and has no focus ring: a phone draws none. */
export const ScaledTextInput = React.forwardRef<unknown, React.ComponentProps<typeof RN.TextInput>>(function ScaledTextInput({ style, maxFontSizeMultiplier, allowFontScaling, ...rest }, ref) {
  return <RN.TextInput {...rest} ref={ref as never} style={[scaledStyle(style, { maxFontSizeMultiplier, allowFontScaling }), { outlineStyle: "none" }] as never} />
})
ScaledTextInput.displayName = "TextInput"

// ---------------------------------------------------------------- safe area

type Edge = "top" | "bottom" | "left" | "right"

/** Screens presented as sheets sit below the status bar, so their top inset is 0. */
export const InsetsContext = React.createContext(INSETS)

export function SafeAreaView({ edges, style, mode, ...rest }: { edges?: Edge[] | Record<string, string>; style?: unknown; mode?: string; [k: string]: unknown }) {
  const insets = React.useContext(InsetsContext)
  const list: Edge[] = Array.isArray(edges) ? edges : edges ? (Object.keys(edges) as Edge[]) : ["top", "bottom", "left", "right"]
  const pad = {
    [mode === "margin" ? "marginTop" : "paddingTop"]: list.includes("top") ? insets.top : 0,
    [mode === "margin" ? "marginBottom" : "paddingBottom"]: list.includes("bottom") ? insets.bottom : 0,
  }
  return <RN.View {...rest} style={[{ flex: 1 }, style, pad]} />
}

export const SafeAreaProvider = ({ children }: { children?: React.ReactNode }) => <>{children}</>
export const useSafeAreaInsets = () => React.useContext(InsetsContext)
export const useSafeAreaFrame = () => FRAME
export const SafeAreaInsetsContext = InsetsContext
export const initialWindowMetrics = { insets: INSETS, frame: FRAME }
export const initialWindowSafeAreaInsets = INSETS
export const useSafeArea = useSafeAreaInsets
export const SafeAreaConsumer = InsetsContext.Consumer
export const SafeAreaContext = InsetsContext
export const withSafeAreaInsets = <P extends object>(Wrapped: React.ComponentType<P & { insets: typeof INSETS }>) =>
  function WithInsets(props: P) {
    return <Wrapped {...props} insets={React.useContext(InsetsContext)} />
  }
export const SafeAreaFrameContext = React.createContext(FRAME)

export const safeArea = {
  SafeAreaView,
  SafeAreaProvider,
  useSafeAreaInsets,
  useSafeAreaFrame,
  SafeAreaInsetsContext,
  SafeAreaFrameContext,
  initialWindowMetrics,
  initialWindowSafeAreaInsets,
  useSafeArea,
  SafeAreaConsumer,
  SafeAreaContext,
  withSafeAreaInsets,
}

// ---------------------------------------------------------------- icons

const map = glyphs as Record<string, number>

function makeIconFamily(family: string) {
  function Icon({ name, size = 24, color, style, ...rest }: { name: string; size?: number; color?: string; style?: unknown; [k: string]: unknown }) {
    // Only Ionicons ships in the preview; other families fall back to the closest Ionicons glyph.
    const code = map[name] ?? map[`${name}-outline`] ?? map[name?.replace(/-(o|alt)$/, "")] ?? map["ellipse-outline"]
    return (
      <RN.Text
        {...rest}
        selectable={false}
        accessibilityElementsHidden
        style={[{ fontFamily: "Ionicons", fontSize: size, lineHeight: size, color, fontWeight: "normal", fontStyle: "normal" }, style]}
      >
        {String.fromCodePoint(code)}
      </RN.Text>
    )
  }
  Icon.displayName = family
  Icon.glyphMap = map
  return Icon
}

export const icons = {
  Ionicons: makeIconFamily("Ionicons"),
  MaterialIcons: makeIconFamily("MaterialIcons"),
  MaterialCommunityIcons: makeIconFamily("MaterialCommunityIcons"),
  Feather: makeIconFamily("Feather"),
  FontAwesome: makeIconFamily("FontAwesome"),
  FontAwesome5: makeIconFamily("FontAwesome5"),
  FontAwesome6: makeIconFamily("FontAwesome6"),
  AntDesign: makeIconFamily("AntDesign"),
  Entypo: makeIconFamily("Entypo"),
  Octicons: makeIconFamily("Octicons"),
  SimpleLineIcons: makeIconFamily("SimpleLineIcons"),
  EvilIcons: makeIconFamily("EvilIcons"),
}

// ---------------------------------------------------------------- gradient & blur

type Point = { x: number; y: number } | [number, number]
const pt = (p: Point | undefined, d: { x: number; y: number }) => (!p ? d : Array.isArray(p) ? { x: p[0], y: p[1] } : p)

/**
 * A native gradient runs from start to end in the box's own proportions (a fraction of the width and of the height),
 * with colour bands square to that line. CSS runs its line through the box's centre at an angle and sizes it to touch
 * the corners, so the angle is derived from the box in pixels and each stop is moved to where the native line puts it.
 * Before the box is measured it falls back to the fractions as they are.
 */
function gradientCss(colors: string[], s: { x: number; y: number }, e: { x: number; y: number }, locations: number[] | undefined, box: { w: number; h: number } | null) {
  const at = (i: number) => locations?.[i] ?? (colors.length > 1 ? i / (colors.length - 1) : 0)
  const dx = box ? (e.x - s.x) * box.w : e.x - s.x
  const dy = box ? (e.y - s.y) * box.h : e.y - s.y
  const length = Math.hypot(dx, dy)
  const angle = (Math.atan2(dx, -dy) * 180) / Math.PI
  if (!box || !length) return { angle, stops: colors.map((c, i) => (locations?.[i] != null ? `${c} ${locations[i] * 100}%` : c)).join(", ") }
  const ux = dx / length
  const uy = dy / length
  // CSS's line is as long as the box's extent along the direction, centred on the box.
  const cssLength = Math.abs(box.w * ux) + Math.abs(box.h * uy)
  const offset = (box.w / 2 - s.x * box.w) * ux + (box.h / 2 - s.y * box.h) * uy
  const stops = colors.map((c, i) => `${c} ${(0.5 + (at(i) * length - offset) / cssLength) * 100}%`).join(", ")
  return { angle, stops }
}

export function LinearGradient({
  colors,
  start,
  end,
  locations,
  style,
  children,
  ...rest
}: {
  colors: string[]
  start?: Point
  end?: Point
  locations?: number[]
  style?: unknown
  children?: React.ReactNode
  [k: string]: unknown
}) {
  const [box, setBox] = React.useState<{ w: number; h: number } | null>(null)
  const { onLayout, ...passed } = rest as { onLayout?: (e: { nativeEvent: { layout: { width: number; height: number } } }) => void }
  const { angle, stops } = gradientCss(colors ?? [], pt(start, { x: 0.5, y: 0 }), pt(end, { x: 0.5, y: 1 }), locations, box)
  return (
    <RN.View
      {...passed}
      onLayout={(ev: { nativeEvent: { layout: { width: number; height: number } } }) => {
        const { width, height } = ev.nativeEvent.layout
        setBox((b) => (b && b.w === width && b.h === height ? b : { w: width, h: height }))
        onLayout?.(ev)
      }}
      style={[{ overflow: "hidden" }, style]}
    >
      {React.createElement("div", {
        "aria-hidden": true,
        style: { position: "absolute", inset: 0, backgroundImage: `linear-gradient(${angle}deg, ${stops})`, pointerEvents: "none" },
      })}
      {children}
    </RN.View>
  )
}

/** expo-blur's Android blur target: the preview draws no blur there, so it only holds its children. */
export const BlurTargetView = RN.View

export function BlurView({ tint, intensity = 50, style, children, ...rest }: { tint?: string; intensity?: number; style?: unknown; children?: React.ReactNode; [k: string]: unknown }) {
  const dark = tint === "dark" || tint === "systemMaterialDark" || tint === "systemChromeMaterialDark"
  const a = Math.min(0.85, 0.35 + intensity / 200)
  // expo-blur blurs on iOS only; on Android it draws just the tint, so the preview does the same.
  const blur = config.platform === "ios" ? `blur(${Math.round(intensity / 4)}px) saturate(1.6)` : undefined
  return (
    <RN.View {...rest} style={[style, { overflow: "hidden" }]}>
      {React.createElement("div", {
        "aria-hidden": true,
        style: {
          position: "absolute",
          inset: 0,
          backdropFilter: blur,
          WebkitBackdropFilter: blur,
          background: dark ? `rgba(20,20,22,${a})` : `rgba(255,255,255,${a})`,
          pointerEvents: "none",
        },
      })}
      {children}
    </RN.View>
  )
}

// ---------------------------------------------------------------- expo-symbols & expo-glass-effect

/** expo-symbols: SF Symbols on iOS / Material Symbols on Android, drawn with the matching Ionicons glyph. */
export function SymbolView({
  name,
  size = 24,
  tintColor,
  type: _type,
  weight: _weight,
  style,
  fallback,
  ...rest
}: {
  name: string | { ios?: string; android?: string; web?: string }
  size?: number
  tintColor?: string
  type?: string
  weight?: string
  style?: unknown
  fallback?: React.ReactNode
  [k: string]: unknown
}) {
  const sf = typeof name === "string" ? name : name.ios
  const md = typeof name === "string" ? name : name.android
  const filled = !!sf && /\.fill$/.test(sf)
  const glyph = previewIcon({ sf, md }, filled) ?? previewIcon({ md }, filled)
  if (!glyph && fallback) return <>{fallback}</>
  const Ion = icons.Ionicons
  return (
    <RN.View {...rest} style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}>
      <Ion name={glyph ?? "ellipse-outline"} size={size} color={tintColor} />
    </RN.View>
  )
}

/** expo-glass-effect: iOS Liquid Glass, approximated with blur and a light rim. */
export function GlassView({ glassEffectStyle, tintColor, isInteractive: _i, style, children, ...rest }: { glassEffectStyle?: string; tintColor?: string; isInteractive?: boolean; style?: unknown; children?: React.ReactNode; [k: string]: unknown }) {
  // Like the device: no glass off iOS, just an unstyled view, so an app that relies on it shows up broken here too.
  if (config.platform !== "ios") return <RN.View {...rest} style={style}>{children}</RN.View>
  const clear = glassEffectStyle === "clear"
  return (
    <RN.View {...rest} style={[style, { overflow: "hidden" }]}>
      {React.createElement("div", {
        "aria-hidden": true,
        style: {
          position: "absolute",
          inset: 0,
          borderRadius: "inherit",
          backdropFilter: `blur(${clear ? 8 : 20}px) saturate(1.8)`,
          WebkitBackdropFilter: `blur(${clear ? 8 : 20}px) saturate(1.8)`,
          background: tintColor ?? (clear ? "rgba(255,255,255,0.10)" : "rgba(255,255,255,0.28)"),
          boxShadow: "inset 0 0 0 0.5px rgba(255,255,255,.45), inset 0 1px 0 rgba(255,255,255,.35)",
          pointerEvents: "none",
        },
      })}
      {children}
    </RN.View>
  )
}
export const GlassContainer = ({ style, children, spacing: _s, ...rest }: { style?: unknown; children?: React.ReactNode; spacing?: number; [k: string]: unknown }) => (
  <RN.View {...rest} style={style}>
    {children}
  </RN.View>
)

// ---------------------------------------------------------------- misc

/** Tells the host which icon colour the app asked for, so its status bar overlay can match what a phone draws. */
export function setStatusBarStyle(style: string) {
  void rpc("ui.statusBar", { style })
}

export function StatusBar({ style = "auto" }: { style?: string }) {
  React.useEffect(() => setStatusBarStyle(style), [style])
  return null
}
;(StatusBar as unknown as { setBarStyle: (style: string) => void }).setBarStyle = (style) => setStatusBarStyle(style === "light-content" ? "light" : style === "dark-content" ? "dark" : "auto")

const FIT: Record<string, string> = { cover: "cover", contain: "contain", fill: "stretch", none: "center", "scale-down": "contain" }

/** expo-image's ImageBackground: the image fills the box and the children sit on it. */
export function ImageBackground({ source, contentFit, style, imageStyle, children, ...rest }: { source?: unknown; contentFit?: string; style?: unknown; imageStyle?: unknown; children?: React.ReactNode; [k: string]: unknown }) {
  return (
    <RN.View style={style as never}>
      <ExpoImage {...rest} source={source} contentFit={contentFit} style={[{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }, imageStyle]} />
      {children}
    </RN.View>
  )
}

/** expo-image's useImage: the preview has no decoded image object, so it hands back the source with the size once known. */
export function useImage(source: unknown) {
  const [size, setSize] = React.useState<{ width: number; height: number } | null>(null)
  const uri = typeof source === "string" ? source : (source as { uri?: string } | null)?.uri
  React.useEffect(() => {
    if (!uri) return
    const img = new window.Image()
    img.onload = () => setSize({ width: img.naturalWidth, height: img.naturalHeight })
    img.src = uri
  }, [uri])
  return size && uri ? { ...size, uri } : null
}

/** expo-image's Image on top of React Native's. */
export function ExpoImage({ source, contentFit, placeholder, transition, style, onLoad, ...rest }: { source?: unknown; contentFit?: string; placeholder?: unknown; transition?: unknown; style?: unknown; onLoad?: (e: unknown) => void; [k: string]: unknown }) {
  const src = typeof source === "string" ? { uri: source } : source
  const uri = (src as { uri?: string } | null | undefined)?.uri
  const resizeMode = (FIT[contentFit ?? "cover"] ?? "cover") as never
  const fade = typeof transition === "number" ? transition : ((transition as { duration?: number } | undefined)?.duration ?? 0)
  // A blurhash or thumbhash placeholder has no image to draw here; only one given as a source does.
  const holder = typeof placeholder === "string" ? { uri: placeholder } : (placeholder as { uri?: string } | undefined)?.uri ? placeholder : undefined
  const [loaded, setLoaded] = React.useState(false)
  React.useEffect(() => setLoaded(false), [uri])
  if (!fade && !holder) return <RN.Image {...rest} onLoad={onLoad as never} source={src as never} resizeMode={resizeMode} style={style as never} />
  // Like expo-image: the placeholder shows until the photo has loaded, then the photo fades in over `transition` ms.
  const fill = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const
  return (
    <RN.View style={[style as never, { overflow: "hidden" }]}>
      {holder && <RN.Image source={holder as never} resizeMode={resizeMode} style={fill} />}
      <RN.Image
        {...rest}
        onLoad={(e: unknown) => {
          setLoaded(true)
          onLoad?.(e)
        }}
        source={src as never}
        resizeMode={resizeMode}
        style={[fill, { opacity: loaded ? 1 : 0, transitionProperty: "opacity", transitionDuration: `${fade}ms` } as never]}
      />
    </RN.View>
  )
}
