// The art-direction vocabulary the planner picks from and the screen coder is
// told to follow. Kept as data so the planner schema, the plan validator and
// the prompts can't drift apart.

import { FONT_PAIRINGS, type FontPairingId } from "@app/shared/app-project/fonts"

export const LAYOUT_ARCHETYPES = {
  "hero-feed": "A large hero or featured card first, then horizontal carousels and image-led cards grouped under section headers (discovery, home, explore).",
  detail: "A full-bleed image or gradient header with the title overlapping it, key facts in a tidy row, then sections, with a sticky bottom call-to-action bar.",
  dashboard: "A greeting, then one full-width StatHero carrying the headline number (very large, with a one-line caption and day dots), a bento grid of stat tiles with mixed sizes, then a short recent-activity list whose rows open their detail screens.",
  list: "A large title, a search field and a row of filter chips, then rich rows (leading image or icon tile, two text lines, trailing meta).",
  form: "A short intro line, grouped fields in surface cards with clear labels and inline validation, one primary button pinned to the bottom.",
  settings: "A profile summary header, then iOS-style grouped inset lists with icon tiles, toggles and chevrons.",
  onboarding: "Full-screen, one idea per step: a big gradient or image area, a bold headline, one line of support text, a primary button and page dots.",
  profile: "A centred avatar with name and meta, a stat strip, then segmented content (posts, saved, about).",
} as const

export type LayoutArchetype = keyof typeof LAYOUT_ARCHETYPES

export const LAYOUT_ARCHETYPE_IDS = Object.keys(LAYOUT_ARCHETYPES) as [LayoutArchetype, ...LayoutArchetype[]]

export const ELEVATION_LEVELS = ["flat", "soft", "lifted"] as const
export type Elevation = (typeof ELEVATION_LEVELS)[number]

const ELEVATION_HINTS: Record<Elevation, string> = {
  flat: "no shadows; separate surfaces with tone and hairline borders",
  soft: "soft, low-opacity shadows on cards",
  lifted: "pronounced layered shadows on cards and floating controls, so surfaces visibly sit above the background",
}

export type ArtDirection = {
  style: string
  typography: string
  fontPairing?: FontPairingId
  signature?: string
  imagery?: string
  elevation?: Elevation
}

/** The app-wide art direction as prompt lines, shared by every stage that writes UI so they agree. */
export function artDirectionLines(d: ArtDirection): string {
  return [
    `Visual direction: ${d.style}.`,
    `Typography: ${d.typography}.${d.fontPairing ? ` The app's font is applied automatically (${FONT_PAIRINGS[d.fontPairing].label}), so lean on weight and size for hierarchy.` : ""}`,
    d.signature ? `Signature motif (use it on every main screen so the app is recognisable): ${d.signature}.` : "",
    d.imagery ? `Imagery style: ${d.imagery}.` : "",
    d.elevation ? `Elevation: ${ELEVATION_HINTS[d.elevation]}.` : "",
  ]
    .filter(Boolean)
    .join("\n")
}
