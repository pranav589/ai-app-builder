// The animation module (@/animation): curated Lottie illustrations (weather,
// ...) generated apps show by name. Ships like the motion kit (platform-kits.ts
// adds it to every workspace, so an import of it always resolves), but unlike
// the kits it is optional: shared/app-project/prune.ts drops it, and the Lottie
// packages it needs, from a project nothing imports it in, so apps that never
// show an animation carry no extra native code.
//
// The catalog (shared/animation/catalog.ts) is serialized into the source, so
// "AnimationName" is a closed union: an invented name fails the typecheck gate.
// It's String.raw: no backticks or dollar-brace in the source.

import { ANIMATIONS, ANIMATION_BASE_URL, ANIMATION_CREDITS, ANIMATION_PATH } from "@app/shared/animation/catalog"

export { ANIMATION_PATH }

const TEMPLATE = String.raw`// Platform module: curated animated illustrations. Import, never rewrite.
// Credits: weather animations are Meteocons by Bas Milius (MIT license); the others are Google's
// animated Noto emoji (CC BY 4.0, which requires the credit AnimationCredits shows).
import * as React from "react"
import { Text as RNText, View, type StyleProp, type ViewStyle } from "react-native"
import LottieView from "lottie-react-native"
import { useReducedMotion } from "react-native-reanimated"
import { Ionicons } from "@expo/vector-icons"
import { useTheme } from "@/theme"

type IconName = React.ComponentProps<typeof Ionicons>["name"]
type Entry = { file: string; icon: IconName; loop: boolean }

const BASE_URL = __BASE_URL__
const CREDITS = __CREDITS__
const ANIMATIONS = {
__ENTRIES__
} as const satisfies Record<string, Entry>

// #region props
/** The name of one animation in the catalog listed with the rules; any other string is a type error. */
export type AnimationName = keyof typeof ANIMATIONS
/** An animated illustration picked by name. A soft icon tile shows while it loads and stays if it can't load (offline), and with the system reduce-motion setting on it shows a still frame. size is its width and height (default 160). loop overrides whether it repeats (the catalog says: weather loops, one-shot moments play once). Decorative: it is hidden from screen readers, so put the meaning in a Text next to it. */
export type AnimationProps = { name: AnimationName; size?: number; loop?: boolean; style?: StyleProp<ViewStyle> }
/** The licence credit for the animations ("Animations: ... (CC BY 4.0)"), a small muted line. Required: show it once, at the bottom of the settings, profile or about screen, in any app that uses an Animation. */
export type AnimationCreditsProps = Record<string, never>
/** What weatherAnimation accepts: a condition's text ("Light rain", "Partly cloudy") or a WMO weather code (Open-Meteo's weather_code). */
export type WeatherCondition = string | number
// #endregion props

const STILL_FRAME = 0.35

export function AnimationCredits({ ...rest }: AnimationCreditsProps) {
  const t = useTheme()
  return <RNText {...rest} style={{ color: t.colors.textMuted, fontSize: 12, textAlign: "center" }}>{"Animations: " + CREDITS}</RNText>
}

export function Animation({ name, size = 160, loop, style, ...rest }: AnimationProps) {
  const t = useTheme()
  const reduced = useReducedMotion()
  const entry: Entry = ANIMATIONS[name]
  const [state, setState] = React.useState<"loading" | "ready" | "failed">("loading")
  const tile = Math.round(size * 0.5)
  return (
    <View {...rest} accessible={false} importantForAccessibility="no-hide-descendants" style={[{ width: size, height: size, alignItems: "center", justifyContent: "center" }, style]}>
      {state === "ready" ? null : (
        <View style={{ width: tile, height: tile, borderRadius: tile / 2, backgroundColor: t.colors.primarySoft, alignItems: "center", justifyContent: "center" }}>
          <Ionicons name={entry.icon} size={Math.round(tile * 0.55)} color={t.colors.primary} />
        </View>
      )}
      {state === "failed" ? null : (
        <LottieView
          source={{ uri: BASE_URL + entry.file }}
          autoPlay={!reduced}
          loop={(loop ?? entry.loop) && !reduced}
          progress={reduced ? STILL_FRAME : undefined}
          onAnimationLoaded={() => setState("ready")}
          onAnimationFailure={() => setState("failed")}
          style={{ position: "absolute", width: size, height: size }}
        />
      )}
    </View>
  )
}

const NIGHT: Partial<Record<AnimationName, AnimationName>> = { sunny: "clear-night", "partly-cloudy": "partly-cloudy-night", "rain-showers": "rain-showers-night" }

function codeName(code: number): AnimationName {
  if (code === 0) return "sunny"
  if (code <= 2) return "partly-cloudy"
  if (code === 3) return "overcast"
  if (code === 45 || code === 48) return "fog"
  if (code >= 51 && code <= 55) return "drizzle"
  if (code === 56 || code === 57 || code === 66 || code === 67) return "sleet"
  if (code >= 61 && code <= 65) return "rain"
  if (code >= 71 && code <= 77) return "snow"
  if (code >= 80 && code <= 82) return "rain-showers"
  if (code === 85 || code === 86) return "snow"
  if (code >= 95) return "thunderstorm"
  return "cloudy"
}

const TEXT_RULES: [RegExp, AnimationName][] = [
  [/tornado/, "tornado"],
  [/thunder|lightning/, "thunderstorm"],
  [/hail/, "hail"],
  [/sleet|freezing|ice pellet|wintry/, "sleet"],
  [/snow|blizzard|flurr/, "snow"],
  [/shower/, "rain-showers"],
  [/drizzle/, "drizzle"],
  [/rain|downpour/, "rain"],
  [/fog|mist/, "fog"],
  [/haze|smoke|dust/, "haze"],
  [/wind|breez|gust/, "wind"],
  [/overcast/, "overcast"],
  [/partly|scattered|few clouds|broken/, "partly-cloudy"],
  [/cloud/, "cloudy"],
  [/clear|sun|fair/, "sunny"],
]

/** The animation for a weather condition (text or WMO code); night: true gives the night version where there is one. Always a valid AnimationName, so pass it straight to Animation. */
export function weatherAnimation(condition: WeatherCondition, opts: { night?: boolean } = {}): AnimationName {
  const text = typeof condition === "string" ? condition.toLowerCase() : ""
  const found = typeof condition === "number" ? codeName(condition) : (TEXT_RULES.find(([re]) => re.test(text))?.[1] ?? "cloudy")
  return opts.night ? (NIGHT[found] ?? found) : found
}
`

const entries = ANIMATIONS.map((a) => `  ${JSON.stringify(a.name)}: { file: ${JSON.stringify(a.file)}, icon: ${JSON.stringify(a.icon)}, loop: ${a.loop} },`).join("\n")

export const ANIMATION_SOURCE = TEMPLATE.replace("__BASE_URL__", JSON.stringify(ANIMATION_BASE_URL)).replace("__CREDITS__", JSON.stringify(ANIMATION_CREDITS)).replace("__ENTRIES__", entries)
