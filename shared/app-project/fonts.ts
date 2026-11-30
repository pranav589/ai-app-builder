// The curated font pairings a generated app can use. One table drives the
// planner's choices, the app's generated fonts module, the preview's
// @font-face rules and the dependency pruning, so they can't drift apart.

export const FONT_WEIGHTS = ["400", "500", "600", "700"] as const
export type FontWeight = (typeof FONT_WEIGHTS)[number]

const WEIGHT_DIR: Record<FontWeight, string> = { "400": "400Regular", "500": "500Medium", "600": "600SemiBold", "700": "700Bold" }

type Family = { pkg: string; name: string }
const INTER: Family = { pkg: "inter", name: "Inter" }
const JAKARTA: Family = { pkg: "plus-jakarta-sans", name: "PlusJakartaSans" }
const MANROPE: Family = { pkg: "manrope", name: "Manrope" }
const FRAUNCES: Family = { pkg: "fraunces", name: "Fraunces" }

export const FONT_PAIRINGS = {
  inter: { label: "Inter: neutral, precise, Apple-like", heading: INTER, body: INTER },
  jakarta: { label: "Plus Jakarta Sans: friendly, modern, slightly rounded", heading: JAKARTA, body: JAKARTA },
  manrope: { label: "Manrope: geometric, crisp, techy", heading: MANROPE, body: MANROPE },
  editorial: { label: "Fraunces headings with Inter body: warm, editorial, premium", heading: FRAUNCES, body: INTER },
} as const satisfies Record<string, { label: string; heading: Family; body: Family }>

export type FontPairingId = keyof typeof FONT_PAIRINGS
export const FONT_PAIRING_IDS = Object.keys(FONT_PAIRINGS) as [FontPairingId, ...FontPairingId[]]

export const isFontPairing = (v: unknown): v is FontPairingId => typeof v === "string" && v in FONT_PAIRINGS

/** Every distinct family across all pairings, e.g. for the preview's @font-face rules. */
export const FONT_FAMILIES: Family[] = [...new Map(Object.values(FONT_PAIRINGS).flatMap((p) => [p.heading, p.body]).map((f) => [f.pkg, f])).values()]

export const fontPackage = (f: Family) => `@expo-google-fonts/${f.pkg}`
/** The name a face is registered under, e.g. "Inter_600SemiBold". It is also the .ttf's file name. */
export const fontFaceName = (f: Family, w: FontWeight) => `${f.name}_${WEIGHT_DIR[w]}`
/** The module path inside the package, e.g. "@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf". */
export const fontFilePath = (f: Family, w: FontWeight) => `${fontPackage(f)}/${WEIGHT_DIR[w]}/${fontFaceName(f, w)}.ttf`

const byWeight = (f: Family) => `{ ${FONT_WEIGHTS.map((w) => `"${w}": "${fontFaceName(f, w)}"`).join(", ")} }`

/** One @font-face rule per face, served from baseUrl (the preview build copies the .ttf files there), so the preview frame can use the faces by name. */
export const previewFontCss = (baseUrl: string) =>
  FONT_FAMILIES.flatMap((f) => FONT_WEIGHTS.map((w) => `@font-face{font-family:${fontFaceName(f, w)};src:url(${baseUrl}/${fontFaceName(f, w)}.ttf) format("truetype");font-display:swap}`)).join("")

export const FONTS_PATH = "fonts/index.ts"

/**
 * The app's own fonts module. Per-project (it names the chosen pairing's
 * packages), so it is generated rather than a constant kit file. With no
 * pairing the app keeps the system font and requires no font package.
 */
export function fontsSource(id?: FontPairingId): string {
  const header = `// Platform module: the app's fonts. Generated from the design's font pairing; never edit.\n`
  if (!id) {
    return `${header}export const FONT_FACES: Record<string, number> = {}\nexport const FONT_FAMILY: Record<"heading" | "body", Record<"400" | "500" | "600" | "700", string> | null> = { heading: null, body: null }\n`
  }
  const { heading, body } = FONT_PAIRINGS[id]
  const faces = [...new Map([heading, body].flatMap((f) => FONT_WEIGHTS.map((w) => [fontFaceName(f, w), fontFilePath(f, w)] as const))).entries()]
  return `${header}export const FONT_FACES: Record<string, number> = {
${faces.map(([name, path]) => `  ${name}: require("${path}"),`).join("\n")}
}
export const FONT_FAMILY: Record<"heading" | "body", Record<"400" | "500" | "600" | "700", string> | null> = {
  heading: ${byWeight(heading)},
  body: ${byWeight(body)},
}
`
}
