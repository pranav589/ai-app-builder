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
- Use the kit's type scale (largeTitle, title, heading, body, callout, caption, label): one largeTitle per screen at the top, callout for muted secondary text. The app's own scale is in kit/style.ts, so never hard-code sizes.
- At most two weights on a screen; let size and spacing, not extra weights, carry the rest.
- Numbers (prices, stats, ratings) are tabular.

## Hierarchy and action
- Exactly one primary action per screen (a primary Button).
- Secondary actions are secondary or ghost Buttons, tinted fills or Chips.

## Imagery
- Lead with the picture: anything that has a photo (a listing, place, product, recipe, person) is shown large with radius.xl, never as a tiny bordered thumbnail beside text, except in a dense list.
- With no photo yet, fall back to a theme gradient; never an empty grey box.

## Restraint
- Premium is mostly what is left out: one focal point per screen, one accent, few borders, few type sizes, no decorative icons. When two elements compete for attention, remove one or shrink it.
- Space is the main tool: group related things tightly and separate groups generously, the same gap between like things everywhere.

## States
- Every list or data screen has an empty state (EmptyState with a short, friendly line and the action that fills it), a loading state (Skeleton blocks shaped like the content, never a lone spinner) and a way back from an error (a message in plain words and a retry).
- A press, a toggle and a save all acknowledge themselves at once: a pressed state, the new value, or a brief confirmation.

## Platform
- The kit and the tab bar already follow each platform (iOS large titles and a floating tab bar, Android Material headers and a bottom navigation bar). Build with them and do not hand-draw a header, tab bar or back button, or write copy that only fits one platform ("swipe from the edge", "tap Settings").
- Touch targets are at least 44pt (iOS) / 48dp (Android); text wraps rather than clips at the largest text size.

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
