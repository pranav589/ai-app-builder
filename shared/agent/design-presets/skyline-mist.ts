import type { DesignPreset } from "./types"

export const skylineMist: DesignPreset = {
  id: "skyline-mist",
  name: "Skyline Mist",
  mode: "light",
  bestFor: "Travel, booking, hospitality and lifestyle apps; airy pastel glass over a sky gradient",
  md: `---
version: 1
name: "Skyline Mist"
colors:
  primary: "#8496E6"
  on-primary: "#FFFFFF"
  surface: "#F4F7FB"
  surface-alt: "#FFFFFF"
  on-surface: "#1C2B41"
  on-surface-variant: "#637388"
  on-surface-muted: "#A0AAB8"
  secondary: "#E8DFD5"
  accent: "#E4E7F5"
  border: "#E8EEF5"
  error: "#E97B86"
  atmos-mist-blue: "#F4F7FB"
  atmos-lavender: "#E4E7F5"
  atmos-warm-sand: "#E8DFD5"
  illus-sky-blush: "#F2D5D0"
  illus-sky-lavender: "#C9C7E0"
  illus-cloud-cream: "#F5E8DA"
  illus-water-teal: "#3F8C9A"
  illus-water-deep: "#1F4A5C"
typography:
  display-lg:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 36px
    fontWeight: 200
    lineHeight: 1.1
    letterSpacing: -0.03em
  display-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 30px
    fontWeight: 300
    lineHeight: 1.15
    letterSpacing: -0.02em
  headline-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 20px
    fontWeight: 300
    lineHeight: 1.25
    letterSpacing: -0.02em
  body-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: -0.005em
  body-sm:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0em
  label-md:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 13px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.01em
  label-uppercase:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 10px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: 0.18em
  caption:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: 0em
  tab-label:
    fontFamily: "Plus Jakarta Sans"
    fontSize: 10px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: 0.04em
rounded:
  sm: 16px
  md: 24px
  lg: 32px
  xl: 40px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 24px
  card-padding: 24px
  section-gap: 40px
icons:
  set: ionicons
  default_variant: outline
  active_variant: outline
  stroke_weight: 1.5px
  default_size: 24px
components:
  card:
    backgroundColor: "rgba(255,255,255,0.40)"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 12px 40px rgba(132,150,230,0.08)"
    rounded: "{rounded.xl}"
    padding: "{spacing.card-padding}"
    textColor: "{colors.on-surface}"
  card-image:
    backgroundColor: "{colors.surface}"
    borderColor: "rgba(255,255,255,0.40)"
    borderWidth: 1px
    boxShadow: "0 16px 40px rgba(132,150,230,0.15)"
    rounded: "{rounded.xl}"
    padding: 0px
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.xl}"
    paddingX: 24px
    paddingY: 18px
    border: none
    boxShadow: "0 12px 40px rgba(132,150,230,0.35)"
    iconSize: 20px
    gap: 8px
  button-secondary:
    backgroundColor: "rgba(255,255,255,0.40)"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 4px 20px rgba(132,150,230,0.05)"
    rounded: "{rounded.lg}"
    paddingX: 16px
    paddingY: 16px
    iconSize: 20px
    gap: 8px
  button-icon-glass:
    backgroundColor: "rgba(255,255,255,0.60)"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 1px 2px rgba(28,43,65,0.04)"
    rounded: "{rounded.full}"
    size: 40px
    textColor: "{colors.on-surface}"
    iconSize: 20px
  button-text:
    backgroundColor: "rgba(255,255,255,0.40)"
    textColor: "{colors.primary}"
    typography: "{typography.body-sm}"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 1px 2px rgba(28,43,65,0.03)"
    rounded: "{rounded.full}"
    paddingX: 12px
    paddingY: 6px
  input-text:
    backgroundColor: "rgba(255,255,255,0.40)"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.md}"
    paddingX: 16px
    paddingY: 16px
    iconSize: 20px
    gap: 12px
    focusRingColor: "{colors.primary}"
  chip:
    backgroundColor: "rgba(255,255,255,0.30)"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-sm}"
    borderColor: "rgba(255,255,255,0.40)"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.full}"
    paddingX: 16px
    paddingY: 12px
    iconSize: 16px
    gap: 8px
  chip-active:
    backgroundColor: "rgba(255,255,255,0.60)"
    textColor: "{colors.primary}"
    typography: "{typography.label-md}"
    borderColor: "rgba(132,150,230,0.30)"
    borderWidth: 1px
    boxShadow: "0 4px 12px rgba(132,150,230,0.15)"
    rounded: "{rounded.full}"
    paddingX: 16px
    paddingY: 12px
  badge-pill:
    backgroundColor: "rgba(255,255,255,0.20)"
    textColor: "{colors.on-primary}"
    typography: "{typography.caption}"
    borderColor: "rgba(255,255,255,0.30)"
    borderWidth: 1px
    boxShadow: "0 4px 12px rgba(0,0,0,0.10)"
    rounded: "{rounded.full}"
    paddingX: 12px
    paddingY: 6px
  avatar:
    backgroundColor: "rgba(255,255,255,0.40)"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 8px 24px rgba(132,150,230,0.15)"
    rounded: "{rounded.full}"
    size: 56px
  list-row:
    backgroundColor: "rgba(255,255,255,0.40)"
    borderColor: "rgba(255,255,255,0.60)"
    borderWidth: 1px
    boxShadow: "0 8px 32px rgba(132,150,230,0.08)"
    rounded: "{rounded.lg}"
    padding: 16px
    gap: 16px
  top-app-bar:
    backgroundColor: "rgba(255,255,255,0.20)"
    textColor: "{colors.on-surface}"
    borderColor: "rgba(255,255,255,0.40)"
    borderWidth: 1px
    boxShadow: none
    height: 88px
    paddingX: 24px
  tab-bar-floating:
    backgroundColor: "rgba(255,255,255,0.60)"
    borderColor: "rgba(255,255,255,0.80)"
    borderWidth: 1px
    boxShadow: "0 16px 40px rgba(132,150,230,0.20)"
    rounded: "{rounded.xl}"
    padding: 8px
    height: 72px
  tab-item-active:
    backgroundColor: "rgba(255,255,255,0.60)"
    textColor: "{colors.primary}"
    typography: "{typography.tab-label}"
    borderColor: "rgba(255,255,255,0.50)"
    borderWidth: 1px
    boxShadow: "0 1px 2px rgba(28,43,65,0.04)"
    rounded: "{rounded.lg}"
    paddingY: 12px
    iconSize: 24px
    gap: 6px
  tab-item-inactive:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.tab-label}"
    border: none
    boxShadow: none
    rounded: "{rounded.lg}"
    paddingY: 12px
    iconSize: 24px
    gap: 6px
---

# Skyline Mist

## Overview

**Airy. Translucent. Ambient.** This aesthetic feels like looking out of a window at altitude — soft pastel light, layers of frosted glass, and barely-there chrome that defers to the imagery beneath it. Every surface is a low-opacity white pane backed by \`BlurView\`, hovering over a gradient page that drifts from cool blue-grey through faint lavender into warm sand.

The system is **flat in mass but layered in transparency**. There are almost no hard borders; instead, hairline white-alpha rims separate planes, and oversized rounded corners (\`{rounded.xl}\` ≈ 40px) make every container feel like a polished pebble. Color is restrained: a single dusty periwinkle carries all primary action and never appears at full saturation in fills, only as the brand stamp on CTAs and active glyphs.

Type does the heavy lifting. Headlines are oversized, drawn at **ExtraLight 200** or **Light 300** with tight negative tracking, then paired with tiny ALL-CAPS metadata at +0.18em tracking. The result is editorial — closer to a high-end travel magazine than a typical product UI — but warmed by the soft palette so it never feels cold.

## Colors

The system runs on **one chrome palette** plus an **atmospheric gradient** behind everything.

- \`{colors.surface}\` (\`#F4F7FB\`) is the base — an off-white with a blue undertone.
- \`{colors.surface-alt}\` (\`#FFFFFF\`) is reserved for solid white inside dense components (card chips, divider mid-points). It is never used as a full-screen background.
- \`{colors.on-surface}\` (\`#1C2B41\`) is a deep navy used for all primary text. Pure black is forbidden.
- \`{colors.on-surface-variant}\` (\`#637388\`) is the workhorse for metadata, captions, inactive states.
- \`{colors.primary}\` (\`#8496E6\`) is a dusty periwinkle — the only saturated color in chrome. Reserved for: primary CTA fills, active tab icons, active chip text, focus rings, accent dots in timelines, and the small "currency / price" emphasis in display numerals.
- \`{colors.secondary}\` (\`#E8DFD5\`) is a warm sand. Appears only as a gradient anchor in the page background and as a tonal accent on small dots / micro-elements. Never used as a button fill.
- \`{colors.accent}\` (\`#E4E7F5\`) is a pale lavender, used identically — gradient anchor only.

**The page background is always a diagonal gradient:** a diagonal \`LinearGradient\` from \`{surface}\` via \`{accent}\` at 40% to \`{secondary}\` at 30%. This is non-negotiable — flat surface backgrounds break the aesthetic immediately.

**Glass tokens are not in the palette but in the components:** every card surface is \`white-40% fill\` (or \`/30\`, \`/50\`, \`/60\` depending on layer depth) with \`BlurView (intensity 50)\` or \`BlurView (intensity 60)\`. White-alpha is the *real* surface system; the named tokens are content colors.

**Illustration palette** (\`illus-*\`) is for photography only — soft sunset blush, lavender mist, cream cloud highlights, and a separate teal/deep-blue water gamut. These never bleed into chrome.

**Tonal recipe — primary at low attention:** for a soft secondary action that still carries primary hue, render \`button-secondary\` with a \`{primary}\` 10% fill and \`{primary}\` text. For a low-key destructive, swap to \`{error}\` text over the same glass.

## Typography

The typeface is **Plus Jakarta Sans** for everything UI, with **Playfair Display** loaded as an optional serif counterpoint and **JetBrains Mono** available for confirmation codes / reference numbers (rarely used).

**Weight strategy is the signature move.** Headlines use **200 (ExtraLight) or 300 (Light)** with aggressive negative letter-spacing (\`-0.02em\` to \`-0.03em\`). Body uses **500 (Medium)**. Labels and metadata jump to **700 (Bold)**. This wide weight gap — extralight headlines next to bold-caps eyebrows — is what gives the aesthetic its editorial feel.

- \`{typography.display-lg}\` and \`{typography.display-md}\` — screen titles, hero phrases, oversized numerals (price totals, time-of-day). Always thin-weight, always tracked tight.
- \`{typography.headline-md}\` — secondary section titles inside the page body.
- \`{typography.body-md}\` — paragraph and field text. Medium weight by default.
- \`{typography.body-sm}\` — supporting text inside cards, secondary metadata.
- \`{typography.label-md}\` — button text, primary card labels, names. Bold.
- \`{typography.label-uppercase}\` — the eyebrow / kicker pattern: uppercase + 0.18em tracking + weight 700 at 10–11px in \`{colors.on-surface-variant}\`. Used liberally above titles, on form-field labels, on chip metadata. This tracked-out caps style is load-bearing.
- \`{typography.caption}\` — short bold pill text (price tags, status badges).
- \`{typography.tab-label}\` — bottom nav.

**Numeric pattern:** prices, times, and codes are rendered in \`{typography.display-md}\` (Light 300, tight tracking) — the thin-weight numeral against bold-caps metadata is a recurring visual rhythm.

## Spacing & Layout

Generous and airy. Side gutters are \`{spacing.gutter}\` (24px) — the screen never feels edge-to-edge. Vertical rhythm between major sections is \`{spacing.section-gap}\` (32–40px). Cards breathe internally at \`{spacing.card-padding}\` (24px), with 16–20px gaps between rows inside.

Components are **never tightly stacked**. Even within a card, items are separated by 20px gaps and hairline \`white-60% fill\` dividers (1px, full-bleed). The aesthetic depends on whitespace; halving the spacing kills it.

The bottom nav is **always floating** with 24px insets on left / right / bottom — never edge-locked. Sticky headers use \`white-20% fill\` (lighter than cards) so the page beneath remains visible through them.

## Elevation & Depth

Depth is conveyed by **transparency stacks**, not hard shadows.

Three opacity tiers form the layer system:
- **Page** — the gradient background, fully visible.
- **Card / chip / list-row** — \`white-30% fill\` to \`/50\`, \`BlurView (intensity 50)\`, hairline \`white-60% border\`.
- **Floating chrome** (CTA, bottom nav, active states) — \`white-60% fill\` to \`/80\`, \`BlurView (intensity 70)\`, hairline \`white-80% border\`.

Shadows are present but soft and tinted with the brand hue. Recipes:
- Card resting: \`boxShadow "0 8px 32px rgba(132,150,230,0.06)"\`
- Card prominent: \`boxShadow "0 12px 40px rgba(132,150,230,0.08)"\`
- Floating CTA / nav: \`boxShadow "0 16px 40px rgba(132,150,230,0.20)"\`
- Primary button: \`boxShadow "0 12px 40px rgba(132,150,230,0.35)"\`
- Image card: \`boxShadow "0 16px 40px rgba(132,150,230,0.15)"\`

Note the alpha is always low and the color is **never neutral grey** — shadows carry the periwinkle tint. Black-tinted shadows would feel foreign.

## Shapes

Radii are unusually large. The base unit is 24px (\`{rounded.md}\`) — already softer than typical mobile UI — and most surfaces step up to 32–40px. The aesthetic philosophy: every container is a **smooth pebble**.

- \`{rounded.sm}\` (16px) — small inner chips, calendar tiles, micro-cards inside a parent card.
- \`{rounded.md}\` (24px) — inputs, list rows, small image frames.
- \`{rounded.lg}\` (32px) — buttons, mid-size cards, image thumbnails in horizontal scrollers.
- \`{rounded.xl}\` (40px) — the hero pattern: the main composite cards on every screen, the floating tab bar, the primary CTA.
- \`{rounded.full}\` — avatars, icon buttons, badges, pill tags.

Rule of thumb: the larger the surface, the larger the radius. A full-bleed hero card uses \`{rounded.xl}\`; a 60px chip uses \`{rounded.full}\`. Mixing 8–12px radii into this system breaks the softness.

## Components

### card

The universal glass surface. Every grouping of content sits on one. \`white-40% fill\` + \`BlurView (intensity 50)\` + \`white-60% border\` + soft periwinkle shadow.

\`\`\`tsx
<BlurView intensity={40} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.40)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", borderRadius: 40, padding: 24, boxShadow: "0 12px 40px rgba(132,150,230,0.08)", overflow: "hidden" }}>
  <Text style={{ fontSize: 10, fontWeight: "700", color: "#637388", textTransform: "uppercase", letterSpacing: 1.8, marginBottom: 6 }}>[Eyebrow]</Text>
  <Text style={{ fontSize: 30, fontWeight: "300", color: "#1C2B41", letterSpacing: -0.75 }}>[Card title]</Text>
</BlurView>
\`\`\`

A **two-column inner row** (the recurring "From / To", "Dates / Passengers" pattern) is composed by placing two white 40% fill, 24px radius, 14px padding, white 50% 1px border sub-cards side by side with 12px gap inside the parent card.

### card-image

Used for any photographic tile (destination cards, hero banners). Image fills the radius; a \`from-black/50 via-black/10 to-transparent\` gradient overlay sits at the bottom 60% to support white text. Caption is bottom-left in \`label-uppercase\` (white/80) with the title in \`display-md\` (light, white). A glass \`badge-pill\` sits bottom-right.

\`\`\`tsx
<View style={{ width: 240, height: 300, borderRadius: 40, overflow: "hidden", borderWidth: 1, borderColor: "rgba(255,255,255,0.40)", boxShadow: "0 16px 40px rgba(132,150,230,0.15)" }}>
  <Image source={{ uri: "[image]" }} contentFit="cover" style={StyleSheet.absoluteFill} />
  <LinearGradient colors={["transparent", "rgba(0,0,0,0.10)", "rgba(0,0,0,0.50)"]} style={StyleSheet.absoluteFill} />
  <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: 20 }}>
    <Text style={{ color: "rgba(255,255,255,0.80)", fontSize: 10, fontWeight: "700", textTransform: "uppercase", letterSpacing: 1.8, marginBottom: 2 }}>[Region]</Text>
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end" }}>
      <Text style={{ fontSize: 24, fontWeight: "300", color: "#FFFFFF", letterSpacing: -0.6 }}>[Place]</Text>
      <BlurView intensity={30} tint="light" style={{ paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.20)", borderWidth: 1, borderColor: "rgba(255,255,255,0.30)", overflow: "hidden" }}>
        <Text style={{ color: "#FFFFFF", fontSize: 12, fontWeight: "700" }}>[Value]</Text>
      </BlurView>
    </View>
  </View>
</View>
\`\`\`

### button-primary

The single saturated CTA in the system. Solid \`{primary}\` fill, white text, oversized radius, and a **deep periwinkle-tinted shadow** that makes it appear to float. An optional white 20% overlay slides up on press for a wash highlight.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ width: "100%", paddingVertical: 16, borderRadius: 40, backgroundColor: "#8496E6", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: "0 12px 40px rgba(132,150,230,0.35)", transform: [{ scale: pressed ? 0.98 : 1 }] })}>
  <Text style={{ color: "#FFFFFF", fontWeight: "500", fontSize: 16, letterSpacing: 0.4 }}>[Action]</Text>
  <Ionicons name="[icon-name]-outline" size={20} color="#FFFFFF" />
</Pressable>
\`\`\`

### button-secondary

Glass tile with icon-on-circle above label. Used for the "quick action" row below the hero card. Stacks vertically: 40px white-glass circle holding a primary-tinted icon, then bold 12px label below.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ flex: 1, paddingVertical: 16, paddingHorizontal: 16, backgroundColor: "rgba(255,255,255,0.40)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", borderRadius: 32, alignItems: "center", gap: 8, boxShadow: "0 4px 20px rgba(132,150,230,0.05)", transform: [{ scale: pressed ? 0.98 : 1 }] })}>
  <View style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.60)", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: "rgba(255,255,255,0.40)", boxShadow: "0 1px 2px rgba(132,150,230,0.10)" }}>
    <Ionicons name="[icon-name]-outline" size={20} color="#8496E6" />
  </View>
  <Text style={{ fontSize: 12, fontWeight: "600", letterSpacing: -0.3, color: "rgba(28,43,65,0.80)" }}>[Label]</Text>
</Pressable>
\`\`\`

### button-icon-glass

Circular header / overlay button. \`white-60% fill BlurView (intensity 30)\` on glass surfaces, or \`white-40% fill BlurView (intensity 30)\` when sitting on top of a photographic hero.

\`\`\`tsx
<BlurView intensity={30} tint="light" style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", boxShadow: "0 1px 2px rgba(132,150,230,0.10)", overflow: "hidden" }}>
  <Pressable style={({ pressed }) => ({ flex: 1, alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? 0.9 : 1 }] })}>
    <Ionicons name="[icon-name]-outline" size={20} color="#1C2B41" />
  </Pressable>
</BlurView>
\`\`\`

### button-text

A pill rendered as glass — used for "See all" links beside section headers. Glass surface, primary text, full radius, low padding.

\`\`\`tsx
<Pressable style={{ backgroundColor: "rgba(255,255,255,0.40)", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 9999, borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", boxShadow: "0 1px 2px rgba(132,150,230,0.10)" }}>
  <Text style={{ fontSize: 12, fontWeight: "600", color: "#8496E6" }}>[Link]</Text>
</Pressable>
\`\`\`

### input-text

Glass field with leading icon. No visible border on focus — the periwinkle ring is subtle, applied as a 1px \`#8496E6\` 30% outer ring while the input is focused.

\`\`\`tsx
<BlurView intensity={30} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.40)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", borderRadius: 24, padding: 16, flexDirection: "row", alignItems: "center", gap: 12, overflow: "hidden" }}>
  <Ionicons name="[icon-name]-outline" size={20} color="#8496E6" />
  <TextInput placeholder="[Placeholder]" placeholderTextColor="rgba(99,115,136,0.50)" style={{ flex: 1, fontSize: 14, fontWeight: "600", color: "#1C2B41" }} />
</BlurView>
\`\`\`

### chip / chip-active

Pill-shaped glass. Inactive uses \`white-30% fill\` with neutral text; active uses \`white-60% fill\` with a \`{primary}\` 30% border and a 1px \`{primary}\` 20% outer ring for a subtle inner glow.

\`\`\`tsx
{/* inactive */}
<Pressable style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.30)", borderWidth: 1, borderColor: "rgba(255,255,255,0.40)" }}>
  <Text style={{ fontSize: 12, fontWeight: "600", color: "#1C2B41" }}>[Label]</Text>
</Pressable>

{/* active */}
<Pressable style={{ paddingHorizontal: 16, paddingVertical: 12, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(132,150,230,0.30)", boxShadow: "0 0 0 1px rgba(132,150,230,0.20), 0 4px 12px rgba(132,150,230,0.15)" }}>
  <Text style={{ fontSize: 12, fontWeight: "700", color: "#8496E6" }}>[Label]</Text>
</Pressable>
\`\`\`

A **horizontally-scrolling tile chip** (used for the calendar / metric strip) is a 80px-wide \`16px radius\` glass tile holding two stacked text rows: tracked-out caps label on top, bold value below. Active variant gains the periwinkle ring.

### badge-pill

Translucent over photography: \`white-20% fill BlurView (intensity 30) white-30% border\` with bold white text. Over chrome: \`white-60% fill\` with \`{on-surface}\` text. Always \`{rounded.full}\` and \`{typography.caption}\`.

### avatar

A 56px circle with a 4px white-alpha ring effect created by wrapping the image in a container with a white 40% fill, a \`BlurView\`, a white 60% border and 4px padding, then fully rounding the image.

\`\`\`tsx
<BlurView intensity={40} tint="light" style={{ width: 56, height: 56, borderRadius: 9999, padding: 4, backgroundColor: "rgba(255,255,255,0.40)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", boxShadow: "0 8px 24px rgba(132,150,230,0.15)", overflow: "hidden" }}>
  <Image source={{ uri: "[avatar]" }} contentFit="cover" style={{ width: "100%", height: "100%", borderRadius: 9999 }} />
</BlurView>
\`\`\`

### list-row

Glass card with leading 48px circle (icon or category mark), flexible center column, trailing icon button. \`white-40% fill + BlurView (intensity 50) + white-60% border + 32px radius\`.

### top-app-bar

Sticky, ultra-translucent: a white 20% fill + a bottom 1px white 40% border. Holds a leading glass icon-button, a centered title block (\`headline-md\` over \`label-uppercase\` metadata), and a trailing icon-button. When the screen has a photographic hero, the top bar is omitted entirely and two free-floating glass icon-buttons sit in the top corners instead.

### tab-bar-floating (signature)

The bottom nav is **always floating** — never edge-locked. Inset 24px from each side and the bottom, it's a \`{rounded.xl}\` glass slab at higher opacity (60%) and stronger blur (\`BlurView (intensity 70)\`) than cards. The active tab is its own \`{rounded.lg}\` glass tile *inside* the slab, lifting slightly with a white 60% fill, white 50% border and a subtle shadow. This nested-glass pattern is signature.

\`\`\`tsx
<View style={{ position: "absolute", bottom: 24, left: 24, right: 24 }}>
  <BlurView intensity={70} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(255,255,255,0.80)", borderRadius: 40, boxShadow: "0 16px 40px rgba(132,150,230,0.20)", padding: 8, flexDirection: "row", justifyContent: "space-between", alignItems: "center", overflow: "hidden" }}>
    <Pressable style={{ flex: 1, paddingVertical: 12, alignItems: "center", gap: 6, borderRadius: 32, backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(255,255,255,0.50)", boxShadow: "0 1px 2px rgba(132,150,230,0.10)" }}>
      <Ionicons name="[icon-name]-outline" size={24} color="#8496E6" />
      <Text style={{ fontSize: 10, fontWeight: "700", color: "#8496E6", letterSpacing: 0.5 }}>[Tab]</Text>
    </Pressable>
    <Pressable style={{ flex: 1, paddingVertical: 12, alignItems: "center", gap: 6, borderRadius: 32 }}>
      <Ionicons name="[icon-name]-outline" size={24} color="rgba(99,115,136,0.80)" />
      <Text style={{ fontSize: 10, fontWeight: "700", color: "rgba(99,115,136,0.80)", letterSpacing: 0.5 }}>[Tab]</Text>
    </Pressable>
  </BlurView>
</View>
\`\`\`

### Composition recipes (not separate components)

- **Eyebrow + headline pair** — the universal pattern for any titled block: \`{typography.label-uppercase}\` in \`{colors.on-surface-variant}\` over \`{typography.display-md}\` or \`{typography.headline-md}\` in \`{colors.on-surface}\`.
- **Two-column metadata strip** inside a card — two white 40% fill, 24px radius, 14px padding, white 50% 1px border sub-cards side by side, each holding a 32px white circle + icon + (eyebrow / value) text stack.
- **Vertical timeline** — a 2px-wide vertical \`LinearGradient\` line from \`{primary}\` at 40% to \`{secondary}\` at 40% between two endpoint dots: a hollow dot with a 2px \`{primary}\` border for origin, a filled \`{secondary}\` dot for destination. Each row to the right of the line uses the eyebrow + value pattern.
- **Horizontal connector** (between two values in a row) — a 1px dashed \`{primary}\` 30% line with a centered icon glyph in a small white plate with 4px horizontal padding.

## Iconography

**Icon set: Ionicons (outline)** — exclusively. The set's slightly geometric, slightly soft outline icons match the type's editorial-meets-friendly tone perfectly.

- Default variant: outline (e.g. \`airplane-outline\`, \`calendar-outline\`).
- Active state: same stroke icon, recolored to \`{colors.primary}\`. **Filled variants are not used** — color does the work, weight stays consistent.
- Sizes: 16px inside dense chips, 20px for inline / button leading icons, 24px for tab bar.
- Color mapping: stroke icons inherit \`currentColor\`; on glass cards they use \`{colors.on-surface-variant}\` for muted icons or \`{colors.primary}\` for accented icons. Pure \`{colors.on-surface}\` is rare for icons — they almost always whisper.

A **categorical brand mark** (used to differentiate items in a list, like "vendor" or "category" tiles) is a 40px circle filled with a soft 2-stop gradient (\`from-{hue}-300 to-{hue}-500\`) holding a white icon. Vary the gradient hue per item; keep saturation low.

## Illustration & Imagery

**Style / Technique**: cinematic atmospheric photography with a soft, diffused, slightly hazy quality — golden-hour or blue-hour lighting, low contrast, generous bloom. Subjects feel observed-from-afar (aerial city, mountain peaks above clouds, atolls seen from a window) rather than crisp documentary close-ups. The mood is contemplative and dream-like.

**Palette**: imagery uses two primary atmospheric gamuts:
- **Warm sunset** — soft blush \`#F2D5D0\`, dusty lavender \`#C9C7E0\`, cream cloud highlights \`#F5E8DA\`, with subtle peach sun-glow.
- **Cool dawn** — pale blue \`#D8E4F0\`, lavender mist, white cloud, with slate-grey accents.

Plus a tropical-water gamut (\`{colors.illus-water-teal}\`, \`{colors.illus-water-deep}\`) used only for water subjects. Photos rarely contain saturated reds, greens, or yellows. The dominant feeling is **pastel washed by light**, never punchy.

**Edge treatment**: photographic, no outlines. Subjects often dissolve into the surrounding atmosphere (clouds bleeding into sky, mountains fading into mist) — there is rarely a hard subject edge.

**Shading & light**: natural soft light, diffused through cloud or atmospheric haze. Highlights are blown gently rather than clipped. Strong directional sun is welcome but always low-angle (sunrise / sunset). No hard studio lighting, no flash, no neon.

**Composition & framing**: centered or rule-of-thirds subject with substantial atmospheric negative space (sky, water, cloud). The subject often occupies less than 40% of the frame; the surrounding "empty" volume carries the mood. Aerial / above-horizon viewpoints recur. Aspect is portrait-tall for cards (4:5 to 3:4) and landscape (16:9 to 3:2) for full-bleed heroes.

**Background within the illustration**: integrated atmosphere — never transparent, never flat color. The background IS the mood.

**Container styling**:
- Frame radius: \`{rounded.xl}\` (40px) for hero scrollers and full-screen image headers; \`{rounded.lg}\` (32px) for smaller thumbnails.
- Border: hairline \`white-40% border\`, 1px, on every framed image to soften the edge against the page gradient.
- Padding: zero — images bleed to the rounded edge. The frame is the radius.
- Container background: matches the page (\`{colors.surface}\`) so any image transparency would reveal page color, but images are always opaque.

**Treatment on the image**: cover-fit, no blend mode, full opacity, no filter. The image speaks for itself.

**Shadow**: \`boxShadow "0 16px 40px rgba(132,150,230,0.15)"\` on framed thumbnails so they appear to lift from the gradient. Full-bleed hero images don't get a shadow — instead, a bottom-up \`LinearGradient\` overlay from \`{surface}\` through \`{surface}\` at 60% to transparent over the bottom 40% blends the image into the page below.

**Aspect ratio rule**: preserve source ratio inside the frame; crop with \`cover-fit\`. Hero headers are typically 3:2 to 5:4 height-to-width; destination thumbnail cards are 4:5 portrait.

**Anti-references**: NOT 3D, NOT illustrated / vector, NOT cartoon, NOT pixel, NOT high-saturation editorial, NOT studio-product-shot, NOT macro-close-up, NOT high-contrast photojournalism, NOT black-and-white.

**Style recipe prompt**:

> *Cinematic atmospheric photograph of [SUBJECT], shot at golden hour or blue hour with soft diffused light. Pastel palette of dusty lavender, blush peach, cream cloud, and pale blue. Low contrast, gentle bloom, hazy atmosphere — subject partially veiled by mist, cloud, or distance. Generous negative space; subject occupies less than half the frame. Aerial or elevated vantage when applicable. Natural integrated background — never flat, never transparent. No hard shadows, no neon, no high saturation, no studio lighting. Quiet, contemplative, dream-like mood.*

For inline categorical marks where photography is overkill, use the **gradient-circle + icon** pattern described in the Components section instead of generating an illustration.

## Hierarchy & Emphasis

Visual weight comes from **size and translucency**, not from saturation or boldness. The loudest thing on any screen is a thin-weight 36px headline against a tracked-out 10px caps eyebrow — the contrast in *style* (extralight vs bold-caps) creates the rhythm.

Saturated periwinkle (\`{colors.primary}\`) is reserved exclusively for: the primary CTA fill, active tab icons + labels, currency totals on confirmation, accent dots on timelines, and icon glyphs inside glass containers. It must never be used as a card background or section divider — that breaks the system instantly.

Metadata always whispers: \`{typography.label-uppercase}\` in \`{colors.on-surface-variant}\` is the universal "supporting role" treatment.

## Distinctive Details

1. **Nested glass** — a glass tile inside a glass slab inside a gradient page. The floating tab bar's active-tab tile is the canonical example: three transparency layers visible simultaneously, each with its own white-alpha border. Replicate this pattern wherever a "selected" or "elevated" sub-state appears within a glass surface.
2. **Periwinkle-tinted soft shadows** — every shadow in the system is \`rgba(132,150,230, ...)\`, never \`rgba(0,0,0, ...)\`. The hue tint is what makes the floating chrome feel like part of the same atmosphere as the page gradient.
3. **Extralight headline + tracked-bold-caps eyebrow** — the recurring two-line typographic stamp. It appears on every section title, every card header, every metadata strip. If you remove this pattern, the design collapses into generic glassmorphism.

## Do's and Don'ts

### Do

- Always ground every screen on the diagonal page gradient (\`from-{surface} via-{accent}/40 to-{secondary}/30\`).
- Pair every headline with a tracked-out caps eyebrow above it.
- Use \`BlurView (intensity 50)\` (or stronger) on every white-alpha surface — the blur is essential.
- Tint shadows with the periwinkle hue, not with black.
- Use \`{rounded.xl}\` (40px) on all hero containers; let radii be larger than feels normal.
- Use weight contrast (200/300 vs 700) instead of color contrast for emphasis.
- Float the bottom nav with 24px insets.

### Don't

- Don't use pure white (\`#FFFFFF\`) as a card background — always use white-alpha + blur.
- Don't use \`{colors.primary}\` as a surface fill (only as an accent and CTA fill).
- Don't introduce hard borders in \`{colors.border}\` grey — borders are always \`white/40\` to \`white/80\`.
- Don't use neutral / black shadows.
- Don't tighten the spacing — the airiness is load-bearing.
- Don't introduce a second sans typeface; Plus Jakarta Sans handles every weight role.
- Don't use filled icon variants — color, not weight, indicates active state.
- Don't put illustrations or photos inside a glass card — photographic frames are solid (image fills the radius); glass cards hold text and chrome only.
- Don't edge-lock the tab bar; it must float.
- Don't use saturated photography — atmospheric pastel only.
`,
}
