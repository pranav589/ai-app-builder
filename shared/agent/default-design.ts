// The design language every generated app follows unless its creator uploads
// their own design.md. Only look-and-feel lives here; rules that keep an app
// correct (touch targets, states, kit usage) stay in the coder's CRAFT rules,
// so an uploaded design.md can replace this whole document safely.

export const DEFAULT_DESIGN_MD = `# Design language

Feels like a top App Store app in 2026: image-first, calm, and identical in rhythm on every screen, the way Airbnb does it.

## Layout
- 4/8pt grid (spacing tokens); the same screen margin on every screen (the kit's <Screen> padding, spacing.lg); generous whitespace; one alignment edge.
- Content first: large titles, clear sections, no visual noise.
- Separate sections with spacing, not divider lines.

## Typography
- Hierarchy comes from weight and size, not color alone.
- Scale: largeTitle 34 (one per screen, at the top), title 28, heading 20, body 17, callout 15 (secondary, muted), caption 13, label 13.
- Numbers (prices, stats, ratings) are tabular.

## Hierarchy and action
- Exactly one primary action per screen (a primary Button, 52pt tall).
- Secondary actions are secondary or ghost Buttons, tinted fills or Chips.

## Imagery
- Lead with the picture: anything that has a photo (a listing, place, product, recipe, person) is shown large with radius.xl, never as a tiny bordered thumbnail beside text, except in a dense list.
- With no photo yet, fall back to a theme gradient; never an empty grey box.

## Rhythm
- Group content under Section headings, with a "See all" action where it leads somewhere.
- Vary the shape of consecutive sections (a hero, then a carousel, then a list) rather than repeating one card list.

## Surfaces
- Cards are elevated by default; outlined for dense lists; tinted for one highlighted summary. Never a card inside a card.
- Shadows come from the theme's shadow tokens only. Floating controls over content use glass.

## Color
- The primary color marks actions and selection; backgrounds stay neutral; the accent appears at most once per screen.
- A branded backdrop (onboarding, a hero with no photo) uses the theme's primary gradient.

## Motion
- Physical and purposeful, never decorative noise. Scale to the app's motion level.
`

/**
 * The block that carries the app's design language into a prompt. A creator's
 * design.md replaces the default outright: it is the sole authority on look and feel.
 */
export function designDocBlock(designDoc?: string | null): string {
  const custom = designDoc?.trim()
  return custom
    ? `# Design system (uploaded by the creator)\nThis document is the only authority on the app's look and feel: palette, typography, spacing, shape, imagery, motion and tone. Follow it exactly. Where it conflicts with any other styling guidance in this prompt, it wins. Technical rules (allowed imports, theme tokens, kit usage, accessibility) still apply. Screen structure is the platform's, not the design system's: the app's tab bar is the platform's native one and the kit's Screen and ListScreen place the header, body, footer and floating button and pad the content for them, so ignore any part of the document that describes a custom or floating bottom navigation, a notched or protruding button on it, or bottom padding reserved to clear it; keep only its colors, shapes, shadows and type.\n\n<design-md>\n${custom}\n</design-md>`
    : `# Design system (default)\n${DEFAULT_DESIGN_MD.trim()}`
}
