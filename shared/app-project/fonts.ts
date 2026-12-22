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
const SPACE_GROTESK: Family = { pkg: "space-grotesk", name: "SpaceGrotesk" }
const NUNITO: Family = { pkg: "nunito", name: "Nunito" }
const PLAYFAIR: Family = { pkg: "playfair-display", name: "PlayfairDisplay" }
const OSWALD: Family = { pkg: "oswald", name: "Oswald" }

// bestFor is what the planner matches the app's category against, so each pairing owns a distinct set of categories.
export const FONT_PAIRINGS = {
  inter: { feel: "neutral, precise, Apple-like", bestFor: "productivity, to-do, notes, utilities, calendars, business tools", heading: INTER, body: INTER },
  jakarta: { feel: "friendly, modern, slightly rounded", bestFor: "social, chat, community, events, dating, habits, general consumer apps", heading: JAKARTA, body: JAKARTA },
  manrope: { feel: "geometric, crisp, calm", bestFor: "health, meditation, wellness, medical, booking and scheduling, home services", heading: MANROPE, body: MANROPE },
  grotesk: { feel: "technical, sharp, confident", bestFor: "finance, budgeting, banking, crypto, investing, analytics, developer and AI tools", heading: SPACE_GROTESK, body: SPACE_GROTESK },
  rounded: { feel: "soft, rounded, playful", bestFor: "kids, education and learning, pets, family, games, language learning", heading: NUNITO, body: NUNITO },
  editorial: { feel: "warm, editorial, premium", bestFor: "food and recipes, restaurants, travel, journaling, books, reading, news, cafes", heading: FRAUNCES, body: INTER },
  luxe: { feel: "elegant, high-contrast, luxurious", bestFor: "fashion, beauty, salons, jewellery, luxury shopping, hotels, weddings, wine, art", heading: PLAYFAIR, body: INTER },
  athletic: { feel: "bold, condensed, energetic", bestFor: "fitness, gym, workouts, running, sports, scores, music and nightlife", heading: OSWALD, body: INTER },
} as const satisfies Record<string, { feel: string; bestFor: string; heading: Family; body: Family }>

export type FontPairingId = keyof typeof FONT_PAIRINGS
export const FONT_PAIRING_IDS = Object.keys(FONT_PAIRINGS) as [FontPairingId, ...FontPairingId[]]

export const isFontPairing = (v: unknown): v is FontPairingId => typeof v === "string" && v in FONT_PAIRINGS

/** Every distinct family across all pairings, e.g. for the preview's @font-face rules. */
export const FONT_FAMILIES: Family[] = [...new Map(Object.values(FONT_PAIRINGS).flatMap((p) => [p.heading, p.body]).map((f) => [f.pkg, f])).values()]

const displayName = (f: Family) => f.name.replace(/([a-z])([A-Z])/g, "$1 $2")

/** How the pairing reads to a person, e.g. "Fraunces + Inter" or "Inter". */
export function fontPairingName(id: FontPairingId): string {
  const { heading, body } = FONT_PAIRINGS[id]
  return heading === body ? displayName(heading) : `${displayName(heading)} + ${displayName(body)}`
}

export const fontPackage = (f: Family) => `@expo-google-fonts/${f.pkg}`
/** The name a face is registered under, e.g. "Inter_600SemiBold". It is also the .ttf's file name. */
export const fontFaceName = (f: Family, w: FontWeight) => `${f.name}_${WEIGHT_DIR[w]}`
/** The module path inside the package, e.g. "@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf". */
export const fontFilePath = (f: Family, w: FontWeight) => `${fontPackage(f)}/${WEIGHT_DIR[w]}/${fontFaceName(f, w)}.ttf`

const byWeight = (f: Family) => `{ ${FONT_WEIGHTS.map((w) => `"${w}": "${fontFaceName(f, w)}"`).join(", ")} }`

/** One @font-face rule per face, served from baseUrl (the preview build copies the .ttf files there), so the preview frame can use the faces by name. */
export const previewFontCss = (baseUrl: string) =>
  FONT_FAMILIES.flatMap((f) => FONT_WEIGHTS.map((w) => `@font-face{font-family:${fontFaceName(f, w)};src:url(${baseUrl}/${fontFaceName(f, w)}.ttf) format("truetype");font-display:swap}`)).join("")

/**
 * The preview's stand-ins for each platform's system font, as weight-keyed families so a 600 picks a real semibold:
 * "PV Inter" for iOS (San Francisco is not free to ship) and "PV Roboto" for Android (its system font has every weight
 * since Android 12). Served from the same folder as previewFontCss.
 */
export const previewSystemFontCss = (baseUrl: string) =>
  [
    ...FONT_WEIGHTS.map((w) => ["PV Inter", w, `Inter_${WEIGHT_DIR[w]}`] as const),
    ...FONT_WEIGHTS.map((w) => ["PV Roboto", w, `Roboto_${WEIGHT_DIR[w]}`] as const),
  ]
    .map(([family, w, file]) => `@font-face{font-family:"${family}";font-weight:${w};src:url(${baseUrl}/${file}.ttf) format("truetype");font-display:swap}`)
    .join("")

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
