import type { DesignPreset } from "./types"

export const sandstoneAtelier: DesignPreset = {
  id: "sandstone-atelier",
  name: "Sandstone Atelier",
  mode: "light",
  bestFor: "Premium shopping, concierge, members-only and slow-living apps; frosted glass on warm cream with gold",
  md: `---
version: 1
name: "Sandstone Atelier"
colors:
  primary: "#C1A673"
  on-primary: "#FFFFFF"
  surface: "#FAF7F2"
  surface-alt: "#FFFFFF"
  surface-muted: "#F2EFEA"
  surface-tonal: "#F0EAE1"
  on-surface: "#23201E"
  on-surface-variant: "#8A827A"
  on-surface-strong: "#4A4542"
  border: "#EBE3D5"
  destructive: "#8C4A4A"
  scrim-glass: "rgba(255,255,255,0.6)"
  scrim-glass-soft: "rgba(255,255,255,0.4)"
typography:
  display-lg:
    fontFamily: Raleway
    fontSize: 36px
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: 0.01em
  display-md:
    fontFamily: Raleway
    fontSize: 30px
    fontWeight: 400
    lineHeight: 1.2
    letterSpacing: 0.01em
  headline-lg:
    fontFamily: Raleway
    fontSize: 24px
    fontWeight: 400
    lineHeight: 1.25
    letterSpacing: 0.015em
  headline-md:
    fontFamily: Raleway
    fontSize: 20px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0.01em
  headline-sm:
    fontFamily: Raleway
    fontSize: 18px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0.01em
  body-md:
    fontFamily: DM Sans
    fontSize: 14px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0em
  body-sm:
    fontFamily: DM Sans
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: 0em
  label-md:
    fontFamily: DM Sans
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: 0.01em
  label-uppercase:
    fontFamily: DM Sans
    fontSize: 11px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0.2em
  label-uppercase-sm:
    fontFamily: DM Sans
    fontSize: 10px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: 0.2em
  caption:
    fontFamily: DM Sans
    fontSize: 12px
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: 0em
rounded:
  sm: 12px
  md: 20px
  lg: 24px
  xl: 32px
  2xl: 40px
  3xl: 48px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  2xl: 48px
  gutter: 24px
  card-padding: 20px
  card-padding-lg: 32px
  section-gap: 48px
icons:
  set: ionicons
  default_variant: outline
  active_variant: filled
  stroke_weight: 1.5px
  default_size: 24px
components:
  card:
    backgroundColor: "{colors.scrim-glass}"
    borderColor: "rgba(255,255,255,0.6)"
    borderWidth: 1px
    boxShadow: "0 12px 40px rgba(209,200,188,0.4)"
    rounded: "{rounded.2xl}"
    padding: "{spacing.card-padding}"
    typography: "{typography.body-md}"
    textColor: "{colors.on-surface}"
  card-tonal:
    backgroundColor: "{colors.surface-tonal}"
    border: none
    boxShadow: none
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding}"
    textColor: "{colors.on-surface-strong}"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 56px
    paddingX: 28px
    gap: 8px
    iconSize: 20px
    border: none
    boxShadow: "0 8px 20px rgba(193,166,115,0.3)"
  button-secondary:
    backgroundColor: "{colors.surface-alt}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-uppercase-sm}"
    borderColor: "{colors.border}"
    borderWidth: 1px
    rounded: "{rounded.full}"
    height: 56px
    paddingX: 24px
    gap: 8px
    iconSize: 16px
    boxShadow: none
  button-text:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.label-uppercase}"
    border: none
    boxShadow: none
    paddingX: 0px
    paddingY: 8px
  button-icon-glass:
    backgroundColor: "{colors.scrim-glass-soft}"
    textColor: "{colors.on-surface}"
    borderColor: "rgba(255,255,255,0.6)"
    borderWidth: 1px
    rounded: "{rounded.full}"
    size: 48px
    iconSize: 22px
    boxShadow: "0 8px 16px rgba(209,200,188,0.3)"
  input-text:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    border: none
    boxShadow: none
    paddingX: 0px
    paddingY: 4px
    focusRingColor: "{colors.primary}"
  chip:
    backgroundColor: "{colors.surface-tonal}"
    textColor: "{colors.on-surface-strong}"
    typography: "{typography.label-uppercase-sm}"
    rounded: "{rounded.full}"
    height: 32px
    paddingX: 14px
    border: none
    boxShadow: none
  chip-active:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-uppercase-sm}"
    rounded: "{rounded.full}"
    height: 32px
    paddingX: 14px
    border: none
    boxShadow: "0 4px 12px rgba(193,166,115,0.25)"
  badge-pill:
    backgroundColor: "rgba(193,166,115,0.1)"
    textColor: "{colors.primary}"
    typography: "{typography.label-uppercase-sm}"
    rounded: "{rounded.full}"
    paddingX: 10px
    paddingY: 4px
    border: none
    boxShadow: none
  avatar:
    backgroundColor: "{colors.surface-tonal}"
    borderColor: "rgba(193,166,115,0.2)"
    borderWidth: 2px
    rounded: "{rounded.full}"
    size: 48px
    boxShadow: none
  list-row:
    backgroundColor: "{colors.scrim-glass}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    borderColor: "rgba(255,255,255,0.6)"
    borderWidth: 1px
    rounded: "{rounded.2xl}"
    paddingX: 16px
    paddingY: 16px
    gap: 16px
    boxShadow: "0 8px 30px rgba(209,200,188,0.3)"
  top-app-bar:
    backgroundColor: "{colors.scrim-glass-soft}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-lg}"
    borderColor: "rgba(255,255,255,0.4)"
    borderWidth: 1px
    rounded: 0px
    paddingX: 24px
    paddingY: 16px
    boxShadow: none
  tab-bar:
    backgroundColor: "rgba(255,255,255,0.7)"
    borderColor: "rgba(255,255,255,0.5)"
    borderWidth: 1px
    rounded: "{rounded.full}"
    height: 64px
    paddingX: 8px
    boxShadow: "0 16px 40px rgba(209,200,188,0.4)"
  tab-item-active:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    iconSize: 24px
    border: none
    boxShadow: none
  tab-item-inactive:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface-variant}"
    iconSize: 24px
    border: none
    boxShadow: none
---

# Sandstone Atelier

## Overview

**Hushed luxury, sun-warmed neutrals, frosted-glass surfaces.** This is a quiet, editorial aesthetic that feels like a leather-bound concierge folio crossed with a Mediterranean afternoon. The mood is unhurried and confident — nothing shouts, everything whispers.

The system is built from three structural moves: a warm cream page surface that reads as paper, translucent white glass cards that float over photography, and a single restrained tan-gold accent that does all the saturation work. Generous whitespace, light type weights, and tracked-out small caps reinforce a magazine-spread restraint.

The aesthetic is a fit for any high-touch, considered category — premium e-commerce, private wealth, members-only services, hospitality, fine objects, slow-living content — anywhere the brief asks for "expensive but never loud."

## Colors

The palette is light-mode only, anchored on a single warm beige page (\`{colors.surface}\`) and a single muted gold accent (\`{colors.primary}\`).

**Chrome roles:**
- \`{colors.surface}\` (\`#FAF7F2\`) — the canvas. Warm off-white with a yellow-cream cast, never pure white.
- \`{colors.surface-alt}\` (\`#FFFFFF\`) — solid white reserved for inputs, secondary buttons, and small lifted tiles inside cards.
- \`{colors.surface-muted}\` / \`{colors.surface-tonal}\` — warm sand tints used for tonal cards, chip fills, and divider backgrounds.
- \`{colors.on-surface}\` (\`#23201E\`) — near-black with a brown undertone; primary text.
- \`{colors.on-surface-strong}\` (\`#4A4542\`) — secondary heading text on tonal surfaces.
- \`{colors.on-surface-variant}\` (\`#8A827A\`) — body subdued text and inactive icons.
- \`{colors.border}\` (\`#EBE3D5\`) — hairline divider, only when a separation is genuinely needed.

**Brand role:**
- \`{colors.primary}\` (\`#C1A673\`) — muted antique gold. Used for: primary CTAs, active tab icon, single-glyph accent icons inside cards, small uppercase action labels (e.g. "View All"), star ratings, and feature-icon tints. NEVER used as a card background — it appears only as small focal accents and one CTA per screen.

**Glass role (signature):**
- \`{colors.scrim-glass}\` and \`{colors.scrim-glass-soft}\` — translucent white at 60% / 40% over a backdrop blur. This is the load-bearing surface treatment for cards, top app bar, tab bar, and overlays on photography.

**Semantic:** \`{colors.destructive}\` (\`#8C4A4A\`) — dusty terracotta, used sparingly. No success/warning roles defined; positive states reuse \`{colors.primary}\`.

**Boundary rule:** the gold and the cream-glass system never trade roles. Gold never becomes a surface; glass never becomes an accent.

## Typography

Three families, each with a precise role:

- **Raleway** (\`{typography.display-lg}\`, \`{typography.display-md}\`, \`{typography.headline-lg}\`, \`{typography.headline-md}\`, \`{typography.headline-sm}\`) — light-to-medium weight (400–500), slightly tracked out (\`+0.01em\` to \`+0.015em\`). Used for ALL titles and headings. The light weight + positive tracking is the signature; do not bold these.
- **DM Sans** (\`{typography.body-md}\`, \`{typography.body-sm}\`, \`{typography.label-md}\`, \`{typography.caption}\`) — neutral grotesque for body, button labels, and helper text. Regular 400 for paragraphs, medium 500 for labels.
- **DM Sans tracked uppercase** (\`{typography.label-uppercase}\`, \`{typography.label-uppercase-sm}\`) — 10–11px, semibold/bold, letter-spacing \`0.2em\`, ALL CAPS. Used for: section eyebrows, metadata captions ("DURATION", "CHECK-IN"), small action labels ("VIEW ALL", "RETURN TO HOME"), itinerary day kickers. This tracked-out small-cap is a defining detail — every screen has at least one.

Playfair Display and JetBrains Mono are loaded by the source but are not actually used in any rendered text — treat them as available secondary serif / mono if a brief needs them, but the primary system is Raleway + DM Sans only.

**Weight rule of thumb:** headings stay light (400) or medium (500); body stays regular (400); only tracked-out micro labels go bold (600–700) to compensate for their tiny size.

## Spacing & Layout

Density is **airy**. The page breathes: section gaps are large (\`{spacing.section-gap}\` = 48px), card interiors are roomy (\`{spacing.card-padding-lg}\` = 32px on hero cards, 20px on standard), and the screen gutter is \`{spacing.gutter}\` = 24px.

Vertical rhythm follows a \`{spacing.xl}\` (32px) → \`{spacing.2xl}\` (48px) cadence between sections, with \`{spacing.lg}\` (24px) between sub-blocks within a section. Internal stack gaps inside cards are \`{spacing.md}\` (16px).

Floating chrome (top app bar, tab bar) sits inset from the screen edges with its own gutter, never edge-to-edge. The tab bar is a floating pill, inset 24px from the bottom and from each side.

## Elevation & Depth

Depth is conveyed by **frosted glass over warm cream**, not stacked shadows. Three tiers:

1. **Page surface** — flat warm cream, no shadow.
2. **Glass card** — translucent white (white 40% to white 60% fill) with a \`BlurView\` (intensity 40 to 60), a hairline white border (\`white-60% border\`), and a soft warm-tinted shadow \`0 12px 40px rgba(209,200,188,0.4)\`. The shadow color matters — it's a warm dusty rose, not neutral grey.
3. **Floating chrome** (tab bar, icon buttons) — same glass treatment with a slightly tighter shadow \`0 8px 16px rgba(209,200,188,0.3)\` to \`0 16px 40px rgba(209,200,188,0.4)\`.

Tonal cards (\`{components.card-tonal}\`) use solid \`{colors.surface-tonal}\` instead of glass and carry no shadow — used when the card sits in a busy context where another glass layer would muddy the read.

The CTA button gets its own colored shadow \`0 8px 20px rgba(193,166,115,0.3)\` to lift the gold off the cream — never a neutral grey shadow.

## Shapes

Generous, soft, never harsh. Radii ladder:

- \`{rounded.sm}\` (12px) — small inline accents (rare).
- \`{rounded.md}\` (20px) — small image thumbnails inside list rows.
- \`{rounded.lg}\` (24px) — tonal cards, secondary surfaces.
- \`{rounded.xl}\` (32px) — standard glass cards, image tiles.
- \`{rounded.2xl}\` (40px) — hero glass cards, large feature tiles, photo cards.
- \`{rounded.3xl}\` (48px) — sheet-style overlays (e.g. the lifted detail sheet that overlaps a hero image).
- \`{rounded.full}\` — all buttons, all chips, all icon buttons, the tab bar, avatars, status dots.

**Rule:** every interactive element is fully rounded (pill or circle); every container is generously rounded (32px+). Sharp corners do not exist in this system except for the page edge itself.

## Components

### card (glass)

The defining surface. Always layered over either the warm page or photography.

\`\`\`tsx
<BlurView intensity={40} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", borderRadius: 40, padding: 20, boxShadow: "0 12px 40px rgba(209,200,188,0.4)", overflow: "hidden" }}>
  <Text style={{ fontFamily: "Raleway", fontSize: 24, letterSpacing: 0.6, color: "#23201E" }}>[Card title]</Text>
  <Text style={{ fontFamily: "DM Sans", fontSize: 14, color: "#8A827A", lineHeight: 23, marginTop: 8 }}>[Card body text]</Text>
</BlurView>
\`\`\`

### card-tonal

For sub-cards inside another card, or for low-key feature tiles. No shadow, solid warm fill.

\`\`\`tsx
<View style={{ backgroundColor: "#F0EAE1", borderRadius: 24, padding: 20 }}>
  <Text style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 2, color: "#8A827A", fontWeight: "700", marginBottom: 4 }}>[Eyebrow]</Text>
  <Text style={{ fontFamily: "DM Sans", fontSize: 14, fontWeight: "500", color: "#23201E" }}>[Value]</Text>
</View>
\`\`\`

### button-primary

Single-color gold pill with a colored shadow. One per screen.

\`\`\`tsx
<Pressable style={{ height: 56, paddingHorizontal: 28, backgroundColor: "#C1A673", borderRadius: 9999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: "0 8px 20px rgba(193,166,115,0.3)" }}>
  <Ionicons name="[icon-name]-outline" size={20} color="#FFFFFF" />
  <Text style={{ fontFamily: "DM Sans", color: "#FFFFFF", fontWeight: "500", letterSpacing: 0.4 }}>[Action label]</Text>
</Pressable>
\`\`\`

### button-secondary

White pill with a hairline border and tracked uppercase micro-label. Used in pairs (e.g. action grid).

\`\`\`tsx
<Pressable style={{ height: 56, paddingHorizontal: 24, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#EBE3D5", borderRadius: 9999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
  <Ionicons name="[icon-name]-outline" size={16} color="#23201E" />
  <Text style={{ fontSize: 10, textTransform: "uppercase", letterSpacing: 2, fontWeight: "700", color: "#23201E" }}>[Label]</Text>
</Pressable>
\`\`\`

### button-icon-glass (signature)

Floating circular glass control used in headers (back, share, favorite, notifications). The translucency over photography is what makes the aesthetic recognizable in screen captures.

\`\`\`tsx
<BlurView intensity={30} tint="light" style={{ width: 48, height: 48, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.40)", borderWidth: 1, borderColor: "rgba(255,255,255,0.40)", boxShadow: "0 8px 16px rgba(209,200,188,0.3)", overflow: "hidden" }}>
  <Pressable style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
    <Ionicons name="[icon-name]-outline" size={24} color="#23201E" />
  </Pressable>
</BlurView>
\`\`\`

### button-text

Tracked uppercase gold link, no background. For "View All" / "See More" affordances.

\`\`\`tsx
<Pressable>
  <Text style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 2.2, color: "#C1A673", fontWeight: "500" }}>[Action]</Text>
</Pressable>
\`\`\`

### input-text

Inputs are NOT bordered boxes — they are transparent fields nested inside a glass card, paired with an uppercase eyebrow label and a circular icon. The card IS the field's visible chrome.

\`\`\`tsx
<View style={{ flexDirection: "row", alignItems: "center", gap: 16, padding: 12, borderRadius: 16 }}>
  <View style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "rgba(193,166,115,0.10)", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <Ionicons name="[icon-name]-outline" size={20} color="#C1A673" />
  </View>
  <View style={{ flex: 1 }}>
    <Text style={{ fontSize: 11, textTransform: "uppercase", letterSpacing: 2.2, color: "#8A827A", fontWeight: "500" }}>[Field label]</Text>
    <TextInput placeholder="[Placeholder]" placeholderTextColor="rgba(138,130,122,0.50)" style={{ padding: 0, fontSize: 16, color: "#23201E", marginTop: 2 }} />
  </View>
</View>
\`\`\`

### chip / chip-active

Pill-shaped, tracked uppercase microtype. Active state is solid gold; inactive is warm tonal.

\`\`\`tsx
<Pressable style={{ height: 32, paddingHorizontal: 14, borderRadius: 9999, backgroundColor: "#F0EAE1", justifyContent: "center" }}>
  <Text style={{ color: "#4A4542", fontSize: 10, textTransform: "uppercase", letterSpacing: 2, fontWeight: "700" }}>[Filter]</Text>
</Pressable>
<Pressable style={{ height: 32, paddingHorizontal: 14, borderRadius: 9999, backgroundColor: "#C1A673", justifyContent: "center", boxShadow: "0 4px 12px rgba(193,166,115,0.25)" }}>
  <Text style={{ color: "#FFFFFF", fontSize: 10, textTransform: "uppercase", letterSpacing: 2, fontWeight: "700" }}>[Active]</Text>
</Pressable>
\`\`\`

### badge-pill

Low-saturation gold-on-cream micro-badge.

\`\`\`tsx
<Text style={{ alignSelf: "flex-start", paddingHorizontal: 10, paddingVertical: 4, borderRadius: 9999, backgroundColor: "rgba(193,166,115,0.10)", color: "#C1A673", fontSize: 10, textTransform: "uppercase", letterSpacing: 2, fontWeight: "700", overflow: "hidden" }}>[Status]</Text>
\`\`\`

### avatar

Circular with a gold-tinted ring. Padded inside the ring (\`p-1\`) so the photo sits in a visible halo.

\`\`\`tsx
<Image source={{ uri: "[url]" }} contentFit="cover" style={{ width: 48, height: 48, borderRadius: 9999, borderWidth: 2, borderColor: "rgba(193,166,115,0.20)", padding: 4 }} />
\`\`\`

### list-row

Horizontal glass card with leading thumbnail or icon, body stack, and trailing chevron.

\`\`\`tsx
<BlurView intensity={40} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.60)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", borderRadius: 32, padding: 16, flexDirection: "row", alignItems: "center", gap: 16, boxShadow: "0 8px 30px rgba(209,200,188,0.3)", overflow: "hidden" }}>
  <View style={{ width: 64, height: 64, borderRadius: 20, overflow: "hidden", flexShrink: 0 }}>
    <Image source={{ uri: "[image]" }} contentFit="cover" style={{ width: "100%", height: "100%" }} />
  </View>
  <View style={{ flex: 1 }}>
    <Text style={{ fontFamily: "Raleway", fontSize: 18, color: "#23201E", letterSpacing: 0.45 }}>[Row title]</Text>
    <Text style={{ fontSize: 12, color: "#8A827A", marginTop: 2 }}>[Meta] • [Meta]</Text>
  </View>
  <View style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "rgba(240,234,225,0.50)", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
    <Ionicons name="chevron-forward" size={20} color="#4A4542" />
  </View>
</BlurView>
\`\`\`

### top-app-bar

Fixed glass bar with a tracked uppercase eyebrow over a Raleway display title on the left, and one or two \`button-icon-glass\` controls on the right.

\`\`\`tsx
<BlurView intensity={40} tint="light" style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 50, backgroundColor: "rgba(255,255,255,0.40)", borderBottomWidth: 1, borderBottomColor: "rgba(255,255,255,0.40)", paddingTop: 56, paddingBottom: 16, paddingHorizontal: 24 }}>
  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", maxWidth: 448, alignSelf: "center", width: "100%" }}>
    <View>
      <Text style={{ fontSize: 12, textTransform: "uppercase", letterSpacing: 2.4, color: "#8A827A", fontWeight: "500", marginBottom: 4 }}>[Eyebrow]</Text>
      <Text style={{ fontFamily: "Raleway", fontSize: 24, letterSpacing: 0.6, color: "#23201E" }}>[Title]</Text>
    </View>
    <BlurView intensity={30} tint="light" style={{ width: 48, height: 48, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.50)", borderWidth: 1, borderColor: "rgba(255,255,255,0.60)", boxShadow: "0 8px 16px rgba(209,200,188,0.3)", overflow: "hidden" }}>
      <Pressable style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
        <Ionicons name="[icon-name]-outline" size={24} color="#23201E" />
      </Pressable>
    </BlurView>
  </View>
</BlurView>
\`\`\`

### tab-bar (floating pill)

A signature floating pill nav, glass-backed, four icon-only items. The active item carries the gold tint plus a tiny gold dot beneath the icon — a quieter active indicator than a pill background.

\`\`\`tsx
<View style={{ position: "absolute", bottom: 24, left: 24, right: 24, zIndex: 50, maxWidth: 448, alignSelf: "center" }}>
  <BlurView intensity={70} tint="light" style={{ backgroundColor: "rgba(255,255,255,0.70)", borderWidth: 1, borderColor: "rgba(255,255,255,0.50)", borderRadius: 9999, height: 64, boxShadow: "0 16px 40px rgba(209,200,188,0.4)", flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 8, overflow: "hidden" }}>
    <Pressable style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <View>
        <Ionicons name="[icon-name]" size={24} color="#C1A673" />
        <View style={{ position: "absolute", bottom: -8, left: "50%", marginLeft: -2, width: 4, height: 4, backgroundColor: "#C1A673", borderRadius: 9999 }} />
      </View>
    </Pressable>
    <Pressable style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="[icon-name]-outline" size={24} color="#8A827A" />
    </Pressable>
    {/* repeat for remaining tabs */}
  </BlurView>
</View>
\`\`\`

### Composition recipes (not separate components)

- **Numbered itinerary / step list** — render as a vertical line with circular nodes (12px solid gold for the active step ringed by a 4px \`{colors.primary}\` 10% ring; 8px border-color for upcoming). Each step sits 48px from the line, with a tracked-uppercase day eyebrow over a medium body title over a muted body description.
- **Stat divider row** — two or three small vertical stacks (\`label-uppercase-sm\` eyebrow over \`label-md\` value), separated by a 1×24px \`{colors.border}\` vertical hairline, framed top and bottom by a 1px \`{colors.border}\` line at 50%.
- **Pull quote** — a glass card with a leading \`ri:double-quotes-l\` glyph in \`{colors.primary}/30\`, body in Raleway italic at headline-md size, attribution avatar centered below with a tracked-uppercase name and muted role caption.
- **Soft accent CTA card** — a glass-or-tonal card with a single huge blurred gold blob in a corner (a 128px fully rounded \`{colors.primary}\` 20% circle, blurred heavily, positioned absolutely 24px beyond the top-right corner) behind the content. Use this for a low-pressure invitation, never for a primary action.
- **Photo card with floating glass caption** — a tall photographic tile (40px radius, soft warm shadow) with a caption (white 20% fill, \`BlurView\`, white 30% border, 24px radius) pinned to the bottom inset by 16px, containing title + meta + price + favorite glass-icon-button.

### Tonal recipe

For a low-attention secondary action where \`button-secondary\`'s hairline feels too crisp, render \`button-secondary\` with a \`#F0EAE1\` fill and no border instead — same dimensions, softer presence.

## Iconography

- **Set:** \`ionicons\` (\`@expo/vector-icons\`). The proportions and slight warmth of its terminals match the editorial feel; other sets feel too engineered here.
- **Default variant:** outline — \`[name]-outline\` — used for inactive tabs, header controls, all inline icons.
- **Active variant:** filled — \`[name]\` — used for the active tab item AND for the gold star rating glyph.
- **Stroke weight:** the set's default outline stroke is correct; do not adjust.
- **Default size:** 24px in chrome (header buttons, tab bar), 20px inline with text labels, 16px in tracked-uppercase contexts and small badges, 12px for inline rating stars.
- **Color usage:** chrome icons inherit \`{colors.on-surface}\` or \`{colors.on-surface-variant}\`; only feature-accent icons (the small icon inside an input row, a feature-grid glyph, the rating star, the active tab) use \`{colors.primary}\`.
- **Quote glyphs** are an exception — the source uses a double-quote glyph for editorial pull-quotes; that's fine to keep as a one-off glyph (e.g. \`MaterialCommunityIcons\` \`format-quote-open\`) since Ionicons lacks a comparable typographic mark.

## Illustration & Imagery

This system is **photography-led**. There are no illustrations in the source — all imagery is rich, atmospheric, golden-hour photography of luxury subjects (architecture, interiors, landscapes, transport, hospitality settings). This is a load-bearing aesthetic choice and must be preserved.

- **Style / Technique:** photographic, never illustrated. Cinematic, warm-graded, soft-focus where appropriate. Looks editorial — closer to a Condé Nast Traveler spread than a stock-photo grid. Lighting is overwhelmingly golden hour or warm interior lamp light; midday hard light and cool/blue tones are out.
- **Palette:** every image carries warm amber, honey, gold, terracotta, and dusky cream tones. Greens and blues, when present, are muted and warm-shifted (sage, mossy teal, dusty turquoise). Saturation is moderate — not flat, but never electric. Reject any image with vivid blues, neon greens, cold whites, or harsh contrast.
- **Edge treatment:** none — full-bleed photography inside a rounded container. No outlines, no frames, no inner border.
- **Shading & light:** soft, directional, warm. Visible sun glow, lens haze, soft falloff into shadow. The image often has a single warm light source from the upper third.
- **Composition & framing:** wide, atmospheric, subject-set-in-context (a chair on a terrace with sea behind, a tent in a savanna, a corridor opening onto a garden). Subjects sit inside their environment rather than centered product-shot style. Negative space is welcomed in sky / water / open ground.
- **Background within the image:** a real environment — sea, sky, grassland, garden — never a studio sweep, never a cut-out, never a flat color.
- **Container styling:** photographic tiles use a 40px radius (\`{rounded.2xl}\`) for the large hero tiles, 32px for medium feature tiles, 20px for small thumbnails (e.g. inside a list row). No border, no inner padding — the image fills the container.
- **Treatment on the image:** \`contentFit="cover"\` on every image. No blend modes. No filters. Opacity is 100% by default; the only exception is feature tiles where 80% opacity is used at rest with a lift to 100% on press, paired with a subtle 1.05 scale transform on the inner image.
- **Shadow on the photo card:** warm-tinted, NOT neutral grey. Hero-scale photo cards: \`boxShadow "0 16px 40px rgba(209,200,188,0.5)"\`. Medium feature tiles: \`boxShadow "0 8px 20px rgba(209,200,188,0.3)"\`. The dusty-rose shadow color blending into the cream page is part of the signature.
- **Aspect ratio rule:** hero tiles are tall portrait (~3:4 or 280×380); feature tiles are wide landscape (2:1, ~128px tall); thumbnails are square (64px–80px). Always crop to fit; do not letterbox.
- **Gradient overlay on photographic cards:** when text sits on top of an image, layer a \`LinearGradient\` from transparent through transparent to black at 60% (or a bottom-up gradient from black at 50% to transparent for bottom-aligned captions) to keep text legible without dimming the whole image.
- **Anti-references:** NOT illustrated, NOT 3D-rendered, NOT vector, NOT cartoon, NOT pastel, NOT cool/blue-graded, NOT high-contrast, NOT studio cut-out, NOT pop-color saturated, NOT flat-shaded.
- **Style recipe prompt** (for image generation when a brief needs new imagery):

  > *Photographic, editorial-quality image of [SUBJECT] set in a real environment. Golden-hour or warm interior lighting, soft directional sunlight from upper-left, gentle haze and lens warmth. Palette dominated by amber, honey, cream, terracotta, and dusky warm neutrals; any greens or blues muted and warm-shifted. Cinematic depth of field with subject grounded in context — wide enough framing to show environment, never product-on-sweep. Soft falloff into shadow, moderate saturation, no harsh contrast. NOT illustrated, NOT 3D, NOT vector, NOT cartoon, NOT pastel, NOT cool/blue-graded, NOT studio cut-out.*

## Hierarchy & Emphasis

Visual weight is carried by **size, image presence, and the singular gold accent** — not by bold type and not by color saturation. Within any screen:

- The largest type (Raleway 30–36px, light weight) anchors the screen.
- Photography is the second loudest element.
- The gold CTA pill (or single gold accent glyph) is the third — and the only saturated thing on the page.
- Tracked-uppercase metadata always whispers; it carries information without competing.

Body text is intentionally muted (\`{colors.on-surface-variant}\`) so headings and imagery can lead. Bold weights are reserved for tiny tracked labels — never for headings, never for body.

## Distinctive Details

- **Frosted glass over warm cream** — translucent white surfaces with backdrop blur, hairline white borders, and dusty-rose-tinted shadows. This is the signature surface system, applied to cards, the top app bar, the floating tab bar, and overlay captions on photography.
- **Tracked-out small caps as the connective tissue** — every screen has \`letter-spacing: 0.2em\` uppercase microtype acting as eyebrows, metadata captions, and small action labels. Without this typographic detail the aesthetic flattens into generic minimalism.
- **The single antique-gold accent** — \`#C1A673\` is the only saturated color in the system, used surgically: one CTA, the active tab indicator, the rating star, the icon tint inside an input row. The discipline of using exactly one accent color is what makes the cream surfaces read as expensive.
- **Warm-tinted shadows** — every shadow uses \`rgba(209,200,188,X)\` (dusty rose) or \`rgba(193,166,115,X)\` (gold). Pure black or neutral grey shadows would break the warmth.

## Do's and Don'ts

### Do

- Use Raleway light/medium for every heading and DM Sans regular for every body paragraph.
- Layer glass cards (white 40% to white 70% fill + \`BlurView\`) over warm cream or photography.
- Use tracked-uppercase microtype (\`tracking-[0.2em]\` 10–11px) for eyebrows, metadata, and small action labels.
- Reserve \`{colors.primary}\` for one CTA per screen, the active tab, and small accent glyphs only.
- Tint shadows warm — \`rgba(209,200,188,X)\` for chrome, \`rgba(193,166,115,X)\` for the primary CTA.
- Crop photography warm and golden — sunset, lamp light, sun haze. Never neutral or cool.
- Round generously: 32–48px on cards and image tiles; full-pill on every interactive element.
- Use the \`button-icon-glass\` floating circle for header controls over photography.

### Don't

- Don't use the gold as a card background or large surface fill — it's an accent, not a surface.
- Don't bold Raleway headings — light/medium is the look; bold breaks the editorial voice.
- Don't use neutral grey shadows — they read industrial and kill the warmth.
- Don't introduce illustrations, vectors, 3D renders, or cartoon imagery — this aesthetic is photography-only.
- Don't use cool-graded, blue-shifted, or high-contrast photography — warm golden tones only.
- Don't add visible borders to inputs — inputs nest inside cards as transparent fields with an icon and an eyebrow label.
- Don't fill chips with the primary color unless they are in active state.
- Don't use multiple saturated colors on one screen — discipline is the point; one accent at a time.
- Don't shrink the radii — anything below 20px on a container reads as wrong for the system.
- Don't use pure white (\`#FFFFFF\`) as the page surface — the cream \`#FAF7F2\` is the canvas.
`,
}
