import type { DesignPreset } from "./types"

export const sunriseCoral: DesignPreset = {
  id: "sunrise-coral",
  name: "Sunrise Coral",
  mode: "light",
  bestFor: "Habit, self-tracking, onboarding and friendly consumer apps; bright off-white with one coral accent",
  md: `---
version: 1
name: "Sunrise Coral"
colors:
  primary: "#FF6B50"
  on-primary: "#FFFFFF"
  surface: "#FFFFFF"
  surface-alt: "#F8F8FB"
  surface-muted: "#F0F0F3"
  on-surface: "#2C2C2E"
  on-surface-variant: "#8E8E93"
  border: "#E5E5EA"
  accent-soft: "#FFEBE8"
  accent-tint: "#FF9F8C"
  error: "#FF3B30"
  info-soft: "#EFF6FF"
  info: "#3B82F6"
typography:
  display-lg:
    fontFamily: Recursive
    fontSize: 48px
    fontWeight: 700
    lineHeight: 1.05
    letterSpacing: -0.02em
  display-md:
    fontFamily: Recursive
    fontSize: 30px
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: -0.02em
  numeral-stat:
    fontFamily: Recursive
    fontSize: 30px
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: -0.02em
  headline-lg:
    fontFamily: Recursive
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Recursive
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: -0.01em
  body-md:
    fontFamily: Recursive
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.5
    letterSpacing: 0em
  body-sm:
    fontFamily: Recursive
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.45
    letterSpacing: 0em
  label-md:
    fontFamily: Recursive
    fontSize: 14px
    fontWeight: 700
    lineHeight: 1
    letterSpacing: -0.01em
  label-sm:
    fontFamily: Recursive
    fontSize: 12px
    fontWeight: 700
    lineHeight: 1
    letterSpacing: 0em
  label-uppercase:
    fontFamily: Recursive
    fontSize: 12px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: 0.12em
  tab-label:
    fontFamily: Recursive
    fontSize: 10px
    fontWeight: 700
    lineHeight: 1
    letterSpacing: 0em
rounded:
  sm: 8px
  md: 16px
  lg: 20px
  xl: 24px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 24px
  card-padding: 24px
  card-padding-tight: 20px
  section-gap: 24px
icons:
  set: ionicons
  default_variant: filled
  active_variant: filled
  default_size: 24px
  tab_size: 28px
components:
  card:
    backgroundColor: "{colors.surface}"
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding}"
    border: none
    boxShadow: "0 4px 20px rgba(0,0,0,0.05)"
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.headline-md}"
    rounded: "{rounded.full}"
    paddingX: 24px
    paddingY: 16px
    border: none
    boxShadow: "0 10px 20px -6px rgba(255,107,80,0.25)"
  button-secondary:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    paddingX: 20px
    paddingY: 12px
    border: none
    boxShadow: none
  button-text:
    backgroundColor: transparent
    textColor: "{colors.primary}"
    typography: "{typography.label-md}"
    border: none
    boxShadow: none
  button-icon:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.on-surface}"
    rounded: "{rounded.full}"
    size: 40px
    iconSize: 24px
    border: none
    boxShadow: "0 1px 2px rgba(0,0,0,0.04)"
  input-text:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-md}"
    rounded: "{rounded.md}"
    height: 56px
    paddingX: 20px
    border: none
    boxShadow: none
    focusRingColor: "{colors.primary}"
  chip:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    paddingX: 16px
    paddingY: 8px
    gap: 8px
    iconSize: 16px
    border: none
    boxShadow: none
  chip-active:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.primary}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    paddingX: 16px
    paddingY: 8px
    gap: 8px
    iconSize: 16px
    borderColor: "{colors.accent-soft}"
    borderWidth: 1px
    boxShadow: none
  badge-pill:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-sm}"
    rounded: "{rounded.full}"
    paddingX: 12px
    paddingY: 4px
    border: none
    boxShadow: none
  badge-circle:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.full}"
    size: 24px
    iconSize: 16px
    border: none
    boxShadow: none
  avatar:
    backgroundColor: "{colors.border}"
    rounded: "{rounded.full}"
    size: 40px
    border: none
    boxShadow: none
  list-row:
    backgroundColor: "{colors.surface-muted}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: 20px
    borderColor: transparent
    borderWidth: 2px
    boxShadow: none
  list-row-active:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    rounded: "{rounded.md}"
    padding: 20px
    borderColor: "{colors.primary}"
    borderWidth: 2px
    boxShadow: none
  progress-bar:
    backgroundColor: "{colors.border}"
    fillColor: "{colors.primary}"
    height: 10px
    rounded: "{rounded.full}"
    border: none
    boxShadow: none
  progress-ring:
    trackColor: "{colors.border}"
    fillColor: "{colors.primary}"
    strokeWidth: 20px
    strokeLinecap: round
  top-app-bar:
    backgroundColor: "{colors.surface-alt}"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-lg}"
    height: 64px
    paddingX: "{spacing.gutter}"
    border: none
    boxShadow: none
  tab-bar:
    backgroundColor: "{colors.surface-alt}"
    height: 80px
    borderColor: "{colors.border}"
    borderWidth: 1px
    boxShadow: none
  tab-item-active:
    textColor: "{colors.primary}"
    typography: "{typography.tab-label}"
    iconSize: 28px
  tab-item-inactive:
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.tab-label}"
    iconSize: 28px
---

# Sunrise Coral

## Overview

**Bright, friendly, quietly premium.** A near-white app surface with a single saturated coral accent doing all the heavy lifting for emphasis, action, and active state. The aesthetic feels like a wellness or self-tracking product — generous whitespace, large rounded surfaces, soft drop-shadows, and chunky bold typography that leans warm rather than clinical.

The mood is **calm but motivating**. Cards float on an off-white page surface with feathery shadows, headings are heavy-weight with tightened tracking, and numerics sit in tabular figures so stat blocks stay tidy. The single coral hue (\`{colors.primary}\`) is precious — it appears as the active fill, the CTA, the active tab, the focus ring, and almost nowhere else. Everything else is grayscale plus a peach-tinted accent surface.

Two type voices coexist: a chunky variable-width sans (Recursive) for everything UI, with the option of an editorial serif (Playfair Display) reserved for moments of warmth that the brief might call for. JetBrains Mono is loaded for any monospaced numeric or code context but not used in the source chrome.

## Colors

The palette is **monochrome + one warm signal color**.

- \`{colors.surface-alt}\` (#F8F8FB) — page background. A barely-blue off-white that lets cards visually lift without needing strong shadows.
- \`{colors.surface}\` (#FFFFFF) — card / sheet surface. Pure white, always sitting above the page on a soft 4px/20px shadow.
- \`{colors.surface-muted}\` (#F0F0F3) — input fills, inactive list-row fills, low-emphasis chip fills. A slightly cooler gray than the page.
- \`{colors.border}\` (#E5E5EA) — hairline dividers, progress-bar tracks, the 1px border at the top of the tab bar.
- \`{colors.on-surface}\` (#2C2C2E) — primary text, headings, hero numerals. Near-black, never pure black.
- \`{colors.on-surface-variant}\` (#8E8E93) — captions, helper copy, inactive labels, axis labels.
- \`{colors.primary}\` (#FF6B50) — the coral. Used for: primary CTA, active tab icon + label, active selection ring (border 2px), filled progress, focus ring, and key numerical highlights inside soft-accent surfaces.
- \`{colors.accent-soft}\` (#FFEBE8) — peach tint. The "selected/active" surface fill behind primary content (e.g. selected option card background, active chip fill, icon-tile background for primary stats).
- \`{colors.accent-tint}\` (#FF9F8C) — secondary coral, available for two-tone moments (a lighter wash, a pressed tier). Use sparingly.
- \`{colors.error}\` (#FF3B30) — destructive only.

**Palette boundaries.** The primary coral never becomes a card background — it appears only as a small fill (CTA, badge, active icon) or as a 2px border on a \`{colors.accent-soft}\` surface. Avoid wide coral fields. Categorical icon tiles inside cards may use a tonal pair other than coral (e.g. a soft blue + blue icon for a water/info metric); such pairs are tonal cousins of the system, not a color expansion.

## Typography

Recursive is the workhorse — variable, modern, slightly rounded. It carries everything from the 10px tab label to the 48px hero numeral. Weight strategy is **bold-or-medium**: 700 for headings, numerals, and labels; 500 for body and helper text. There is no 400 or 600 in regular use.

- \`{typography.display-lg}\` — hero numerals (large counters, primary stat displays).
- \`{typography.display-md}\` — screen-level title (\`Today\`, \`Me\`).
- \`{typography.numeral-stat}\` — repeated stat-grid numerals; tabular figures (\`fontVariant: ["tabular-nums"]\`) are mandatory so columns of numbers align.
- \`{typography.headline-lg}\` — top-app-bar centered title.
- \`{typography.headline-md}\` — card title; primary-CTA label; in-card option title.
- \`{typography.body-md}\` — body and paragraph copy.
- \`{typography.body-sm}\` — helper / explanatory copy under a title.
- \`{typography.label-md}\` — secondary-action labels, "See All" / "Edit" links (used at primary color).
- \`{typography.label-sm}\` — chip labels, badge text.
- \`{typography.label-uppercase}\` — section kickers / metadata captions, always uppercase, tracked +0.12em (e.g. small "STREAK" / "GOAL" labels under a numeral).
- \`{typography.tab-label}\` — bottom-tab labels.

Tighten tracking on anything 18px+ to about -0.01em / -0.02em. Numerals always use \`tabular-nums\`. Letter-spacing widens to +0.12em only for the uppercase kicker role.

## Spacing & Layout

Density is **airy**. The screen edge gutter is \`{spacing.gutter}\` (24px); cards stack with a \`{spacing.section-gap}\` of 24px between them. Inside a card, padding is \`{spacing.card-padding}\` (24px) for normal cards, dropping to \`{spacing.card-padding-tight}\` (20px) for compact metric tiles. Vertical rhythm inside cards uses 16–24px gaps between groups.

The bottom tab bar reserves an 80px safe band at the bottom of every screen, plus 24px of additional content padding so the last card never crowds the chrome.

Headers sit with 48px (\`pt-12\`) of top padding so the screen title breathes against the status bar.

## Elevation & Depth

Two depth tiers, both gentle.

1. **Page → card.** Every card sits on a single recipe: \`boxShadow: "0 4px 20px rgba(0,0,0,0.05)"\`. Soft, diffuse, never directional. The shadow is barely visible but enough to lift white cards off the off-white page.
2. **Surface → primary action.** The primary CTA carries a colored shadow tied to its own hue: \`boxShadow: "0 10px 20px -6px rgba(255,107,80,0.25)"\`. This is the only colored shadow in the system; it makes the CTA feel like the warmest, most lifted element on screen.

Everything else is flat. Inputs, list rows, chips, badges, and the tab bar use tonal fills + (where needed) a 1px hairline border, never a shadow. Pressed states scale to 0.95; there is no hover-elevation move.

## Shapes

The radius language is **generously rounded**.

- \`{rounded.sm}\` (8px) — tiny details only (chart bar tops, micro-badges).
- \`{rounded.md}\` (16px) — option-cards inside a list, inputs, icon-buttons that aren't fully circular, internal tile surfaces.
- \`{rounded.lg}\` (20px) — the canonical card radius. Every top-level card uses this.
- \`{rounded.xl}\` (24px) — slightly larger surfaces if needed.
- \`{rounded.full}\` — pills (CTA, chip, badge), avatar, circular icon-buttons, progress bars, the inner accent tile surrounding a numeral.

Rule: any interactive element that isn't a full card defaults to \`{rounded.full}\`. Cards are 20px. Internal tiles inside a card step down to 16px so they read as nested.

## Components

### card

Tokens: \`{components.card}\`. White, 20px radius, soft shadow, 24px padding. The default container for everything.

\`\`\`tsx
<View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 24, boxShadow: "0 4px 20px rgba(0,0,0,0.05)" }}>
  <Text style={{ fontSize: 18, fontWeight: "700", letterSpacing: -0.45, color: "#2C2C2E" }}>[Card title]</Text>
  <Text style={{ fontSize: 14, fontWeight: "500", color: "#8E8E93", marginTop: 4 }}>[Helper copy]</Text>
</View>
\`\`\`

### button-primary

Tokens: \`{components.button-primary}\`. Coral pill with colored drop-shadow. Always weight 700, 18px for a full-width primary CTA; a 0.95 scale is the canonical press state.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ width: "100%", backgroundColor: "#FF6B50", paddingVertical: 16, borderRadius: 9999, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, boxShadow: "0 10px 20px -6px rgba(255,107,80,0.25)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <Text style={{ color: "#FFFFFF", fontWeight: "700", fontSize: 18 }}>[CTA label]</Text>
  <Ionicons name="[icon-name]" size={20} color="#FFFFFF" />
</Pressable>
\`\`\`

### button-secondary

Tokens: \`{components.button-secondary}\`. Muted-gray pill, no shadow. Use for non-emphasized chrome actions.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ backgroundColor: "#F0F0F3", paddingHorizontal: 20, paddingVertical: 12, borderRadius: 9999, alignSelf: "flex-start", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <Text style={{ color: "#2C2C2E", fontWeight: "700", fontSize: 14 }}>[Label]</Text>
</Pressable>
\`\`\`

### button-text

Inline link-like action, used for "See All", "Join More" affordances inside a card header. Coral, semibold, no underline.

\`\`\`tsx
<Pressable><Text style={{ color: "#FF6B50", fontSize: 14, fontWeight: "700" }}>[Action]</Text></Pressable>
\`\`\`

For a *low-emphasis* text action (e.g. an "Edit" affordance), use the same shape but with \`#8E8E93\` text that turns \`#FF6B50\` when pressed — the gray-to-coral shift is the signature transition.

### button-icon

A floating circular icon button (e.g. back arrow). White surface, hairline shadow, 40px square.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 9999, backgroundColor: "#FFFFFF", boxShadow: "0 1px 2px rgba(0,0,0,0.05)", alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? 0.9 : 1 }] })}>
  <Ionicons name="[icon-name]-outline" size={24} color="#2C2C2E" />
</Pressable>
\`\`\`

A square-ish 56×56 inline-action variant exists (e.g. an "add" button next to an input): same tokens but with \`{rounded.md}\` and the coral fill — used as the primary submit cap on a single-field form.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ height: 56, width: 56, backgroundColor: "#FF6B50", borderRadius: 16, alignItems: "center", justifyContent: "center", boxShadow: "0 10px 20px -6px rgba(255,107,80,0.2)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <Ionicons name="[icon-name]" size={28} color="#FFFFFF" />
</Pressable>
\`\`\`

### input-text

Tokens: \`{components.input-text}\`. Tonal-fill rounded rectangle, no border, no shadow. Placeholder uses muted-foreground at 50% opacity. Focus state is a 2px ring at coral 20%.

\`\`\`tsx
<View style={{ flex: 1, justifyContent: "center" }}>
  <TextInput
    placeholder="[Placeholder]"
    placeholderTextColor="rgba(142,142,147,0.50)"
    style={{ width: "100%", height: 56, backgroundColor: "#F0F0F3", borderRadius: 16, paddingHorizontal: 20, fontSize: 20, fontWeight: "700", borderWidth: 2, borderColor: focused ? "rgba(255,107,80,0.20)" : "transparent" }}
    onFocus={() => setFocused(true)}
    onBlur={() => setFocused(false)}
  />
  <Text style={{ position: "absolute", right: 20, color: "#8E8E93", fontWeight: "700" }}>[Unit]</Text>
</View>
\`\`\`

### chip / chip-active

Tokens: \`{components.chip}\`, \`{components.chip-active}\`. Inactive chips use the muted-fill on muted-foreground; active chips use the peach \`{colors.accent-soft}\` with coral text and a hairline coral-tinted border. Both are full-pill, both carry a small leading icon at 16px.

\`\`\`tsx
{/* inactive */}
<View style={{ backgroundColor: "rgba(229,229,234,0.40)", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 9999, flexDirection: "row", alignItems: "center", gap: 8, alignSelf: "flex-start" }}>
  <Ionicons name="[icon-name]" size={16} color="#8E8E93" />
  <Text style={{ fontSize: 12, fontWeight: "700", color: "#8E8E93" }}>[Label]</Text>
</View>

{/* active */}
<View style={{ backgroundColor: "#FFEBE8", paddingHorizontal: 16, paddingVertical: 8, borderRadius: 9999, flexDirection: "row", alignItems: "center", gap: 8, borderWidth: 1, borderColor: "rgba(255,107,80,0.10)", alignSelf: "flex-start" }}>
  <Ionicons name="[icon-name]" size={16} color="#FF6B50" />
  <Text style={{ fontSize: 12, fontWeight: "700", color: "#FF6B50" }}>[Label]</Text>
</View>
\`\`\`

### badge-pill / badge-circle

Pills for inline status, circles for numeric/check confirmations. The check-mark badge inside a selected option card is the canonical badge-circle.

\`\`\`tsx
<View style={{ width: 24, height: 24, borderRadius: 9999, backgroundColor: "#FF6B50", alignItems: "center", justifyContent: "center" }}>
  <Ionicons name="checkmark-done" size={16} color="#FFFFFF" />
</View>
\`\`\`

### avatar

40px circle, image fills, no ring, no shadow. Sits in the right of the top app bar.

\`\`\`tsx
<View style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "#E5E5EA", overflow: "hidden" }}>
  <Image source={{ uri: "[url]" }} accessibilityLabel="[Alt]" contentFit="cover" style={{ width: "100%", height: "100%" }} />
</View>
\`\`\`

### list-row / list-row-active

A list row in this aesthetic is a **selectable option card**, not a divider-separated row. Inactive rows have a muted tonal fill and a transparent 2px border (so the layout doesn't shift on selection); active rows swap to \`{colors.accent-soft}\` with a 2px coral border. Internal padding 20px, radius 16px.

\`\`\`tsx
{/* inactive */}
<Pressable style={{ padding: 20, borderRadius: 16, backgroundColor: "rgba(240,240,243,0.40)", borderWidth: 2, borderColor: "transparent" }}>
  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
    <Text style={{ fontSize: 24, fontWeight: "700", letterSpacing: -0.6, color: "#2C2C2E" }}>[Title]</Text>
  </View>
  <Text style={{ fontSize: 14, fontWeight: "500", color: "#2C2C2E" }}>[Subtitle]</Text>
  <Text style={{ fontSize: 12, color: "#8E8E93", marginTop: 4 }}>[Description]</Text>
</Pressable>

{/* active */}
<Pressable style={{ padding: 20, borderRadius: 16, backgroundColor: "#FFEBE8", borderWidth: 2, borderColor: "#FF6B50" }}>
  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
    <Text style={{ fontSize: 24, fontWeight: "700", letterSpacing: -0.6, color: "#2C2C2E" }}>[Title]</Text>
    <View style={{ width: 24, height: 24, borderRadius: 9999, backgroundColor: "#FF6B50", alignItems: "center", justifyContent: "center" }}>
      <Ionicons name="checkmark-done" size={16} color="#FFFFFF" />
    </View>
  </View>
  <Text style={{ fontSize: 14, fontWeight: "500", color: "#FF6B50" }}>[Subtitle]</Text>
  <Text style={{ fontSize: 12, color: "#8E8E93", marginTop: 4 }}>[Description]</Text>
</Pressable>
\`\`\`

### progress-bar

10px tall, full-pill ends, gray track + coral fill. Always paired above with a row showing a label (left, bold) and percentage (right, coral, bold).

\`\`\`tsx
<View style={{ gap: 8 }}>
  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
    <Text style={{ fontWeight: "700", color: "#2C2C2E" }}>[Label]</Text>
    <Text style={{ fontSize: 12, fontWeight: "700", color: "#FF6B50" }}>[N]%</Text>
  </View>
  <View style={{ height: 10, width: "100%", backgroundColor: "#E5E5EA", borderRadius: 9999, overflow: "hidden" }}>
    <View style={{ height: "100%", backgroundColor: "#FF6B50", borderRadius: 9999, width: "[N]%" }} />
  </View>
</View>
\`\`\`

### progress-ring

Centerpiece of a hero card. SVG-based, 256px square, 20px stroke, coral fill on a gray-at-50%-opacity track, \`stroke-linecap: round\`. A small white-with-coral-border 32px puck rides the active arc to mark current position. Center stack: small \`{label-uppercase}\` peach pill ("kicker"), then \`{display-lg}\` numeral with \`tabular-nums\`, then \`{body-md}\` muted "Goal" caption.

### top-app-bar

The page header. 48px top padding, screen title left-aligned (or centered with a back-button on detail screens), avatar or trailing action on the right. Sub-line in \`{body-sm}\` muted directly under the title.

\`\`\`tsx
<View style={{ paddingHorizontal: 24, paddingTop: 48, paddingBottom: 16, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
  <View>
    <Text style={{ fontSize: 30, fontWeight: "700", letterSpacing: -0.75, color: "#2C2C2E" }}>[Screen title]</Text>
    <Text style={{ color: "#8E8E93", fontSize: 14, fontWeight: "500" }}>[Sub-line]</Text>
  </View>
  <View style={{ width: 40, height: 40, borderRadius: 9999, backgroundColor: "#E5E5EA", overflow: "hidden" }}>
    <Image source={{ uri: "[url]" }} accessibilityLabel="[Alt]" contentFit="cover" style={{ width: "100%", height: "100%" }} />
  </View>
</View>
\`\`\`

For detail screens, swap the avatar for an icon button on the left and center the title:

\`\`\`tsx
<View style={{ paddingHorizontal: 24, paddingTop: 48, paddingBottom: 16, flexDirection: "row", alignItems: "center" }}>
  <Pressable style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 9999, backgroundColor: "#FFFFFF", boxShadow: "0 1px 2px rgba(0,0,0,0.05)", alignItems: "center", justifyContent: "center", marginLeft: -8, transform: [{ scale: pressed ? 0.9 : 1 }] })}>
    <Ionicons name="arrow-back" size={24} color="#2C2C2E" />
  </Pressable>
  <View style={{ flex: 1, alignItems: "center", paddingRight: 32 }}>
    <Text style={{ fontSize: 20, fontWeight: "700", color: "#2C2C2E" }}>[Detail title]</Text>
  </View>
</View>
\`\`\`

### tab-bar / tab-item-active / tab-item-inactive

Fixed bottom bar, 80px tall, translucent off-white with a \`BlurView\`, 1px top hairline. Tabs are equal-width, icon (28px) above a 10px label. Inactive tabs at 50% opacity in muted-foreground; active tab in coral, no pill, no underline — color + opacity is the only state difference.

\`\`\`tsx
<BlurView intensity={50} tint="light" style={{ position: "absolute", bottom: 0, left: 0, right: 0, backgroundColor: "rgba(248,248,251,0.80)", borderTopWidth: 1, borderTopColor: "#E5E5EA", flexDirection: "row", justifyContent: "space-around", alignItems: "center", height: 80, paddingBottom: 8, zIndex: 50 }}>
  <Pressable style={{ alignItems: "center", justifyContent: "center", gap: 4, width: "100%", height: "100%", flex: 1 }}>
    <Ionicons name="[icon-name]" size={28} color="#FF6B50" />
    <Text style={{ fontSize: 10, fontWeight: "700", color: "#FF6B50" }}>[Active]</Text>
  </Pressable>
  <Pressable style={{ alignItems: "center", justifyContent: "center", gap: 4, width: "100%", height: "100%", flex: 1, opacity: 0.5 }}>
    <Ionicons name="[icon-name]" size={28} color="#8E8E93" />
    <Text style={{ fontSize: 10, fontWeight: "500", color: "#8E8E93" }}>[Inactive]</Text>
  </Pressable>
</BlurView>
\`\`\`

### Composition recipes (not separate components)

- **Stat tile.** A small tile inside a card grid: render a \`{rounded.full}\` accent-soft circle (40px) with a coral icon at 20px in the top-left, a \`{body-sm}\` muted label below, and a \`{headline-md}\` numeral as the value. Whole tile sits in a \`{components.card}\` with \`{spacing.card-padding-tight}\`.
- **Stat-grid (lifetime stats).** A 2-column grid inside a single card, 32px row gap and 16px column gap. Each cell is a left-aligned \`{numeral-stat}\` followed by a \`{body-sm}\` muted caption underneath. No icons, no separators — typography does the work.
- **Achievement chip group.** A wrapping row (8px gap) of \`chip\` / \`chip-active\` items. Earned achievements use \`chip-active\`; locked ones use the inactive variant.
- **Categorical icon-tile pair.** Inside a metric card, the icon sits in a 40px \`{rounded.full}\` tile filled with \`accent-soft\` (icon coral) for the primary metric, OR a tonal cousin (e.g. a \`#EFF6FF\` fill with a \`#3B82F6\` icon) for a categorical second metric. Tonal cousins are reserved for genuinely categorical, mutually-exclusive metrics — never for variant emphasis.
- **Mini bar chart.** A bottom-aligned row (8px gap) of equal-width columns; each column is a single \`#E5E5EA\` rectangle with \`{rounded.lg}\` top corners and a height set per data point, plus a \`{body-sm}\` axis letter underneath. The "current/peak" column swaps fill to \`{colors.primary}\` plus the colored CTA shadow recipe at -6 / 0.2 alpha.

### Tonal recipes

- *Low-emphasis primary* — render \`button-primary\` with a \`#FFEBE8\` fill and \`#FF6B50\` text and drop the shadow. Use only when a screen needs two stacked primary-feeling actions.
- *Selected state on any tile* — swap surface from \`{colors.surface-muted}\` to \`{colors.accent-soft}\` and add a 2px \`{colors.primary}\` border. Inactive variant must already reserve a 2px transparent border to avoid layout shift.

## Iconography

**Ionicons, filled variant.** This is the dominant icon family — its rounded, slightly chunky filled icons match the typography's weight and the soft-radii surface vocabulary.

- Default variant: filled (e.g. \`[icon-name]\`).
- Outline variant: \`-outline\` is reserved for chrome utility icons inside button-icon containers (back arrows and similar) where a thinner stroke reads better at small sizes against a white surface.
- Active vs inactive states do NOT swap variants — both use the filled variant. State is communicated by color (coral vs muted-foreground) and opacity (active 100%, inactive 50%).
- Default size 24px in body contexts, 28px in tab bar, 16px inside chips, 20px inside circular icon-tiles.
- Always size with the icon's \`size\` prop (24, 28), never with a wrapper's width/height.

## Illustration & Imagery

**Note**: the only image in the source is a small profile avatar photograph; there are no illustrations. The aesthetic *welcomes* imagery (it has the warmth, palette, and shape language for it), so this section infers a treatment that would feel native — treat as a starting point, not ground truth.

- **Style / Technique**: soft flat-vector with very subtle 2D shading. Rounded silhouettes, no hard geometry, gentle organic curves. Could also be soft-airbrushed gradient illustration in the same palette. Would NOT be 3D, claymation, photographic, or pixel.
- **Palette**: limited to 3–5 colors per illustration drawn from the system: coral (\`{colors.primary}\`), peach (\`{colors.accent-soft}\`), light coral (\`{colors.accent-tint}\`), warm gray (\`{colors.on-surface-variant}\`), and the page off-white (\`{colors.surface-alt}\`) for backgrounds. Accent dabs of a single tonal cousin (a soft sky-blue) are permitted. No saturated greens, no purples, no full-spectrum rainbows.
- **Edge treatment**: no outlines, OR a single very thin coral stroke (1–1.5px, \`{colors.primary}\` at full opacity) used as a sparing accent on focal shapes. Never a heavy black outline.
- **Shading & light**: flat or one-tonal-step soft shading. A subtle warm light from upper-left if any. No hard cel-shading, no rim-lighting.
- **Composition & framing**: subject occupies ~60–70% of canvas, generous breathing room, centered or slightly off-center. Background within the illustration is the page surface or transparent — never a colored field.
- **Background within the illustration**: transparent, OR flat \`{colors.surface-alt}\`. Illustrations sit directly on a card; they don't bring their own colored frame.
- **Container styling**: when an illustration sits inside a card, the card itself is the frame — \`{rounded.lg}\` white surface with the standard \`0 4px 20px rgba(0,0,0,0.05)\` shadow. No additional inner frame around the illustration. Padding around the illustration matches \`{spacing.card-padding}\` on all sides.
- **Treatment on the image**: \`contentFit="cover"\` for photographic content (avatars), \`contentFit="contain"\` for illustration art. No blend modes, no opacity reductions, no filters. Images sit at full fidelity.
- **Shadow on the image / its frame**: none on the image itself — the containing card carries the only shadow.
- **Aspect ratio rule**: illustrations preserve source ratio inside an aspect-ratio box (typically 4:3 or 1:1 inside a card hero slot). Photographs (avatars) are always cropped to a perfect circle via \`{rounded.full}\` + \`contentFit="cover"\`.
- **Anti-references**: NOT 3D, NOT claymation, NOT photoreal, NOT heavy black outlines, NOT pastel macarons, NOT bright cartoon, NOT gradient meshes, NOT sticker style with thick white outlines.
- **Style recipe prompt**: *"Soft flat-vector illustration of [SUBJECT], rounded organic silhouettes, 3–5 colors drawn from a coral / peach / warm-gray / off-white palette with at most one accent of soft sky-blue. No outlines or a single thin coral stroke as accent only. Flat shading or a single soft tonal step, gentle warm light from upper-left. Generous negative space, subject centered at ~65% of canvas, transparent or off-white background. Calm, friendly, premium-wellness mood. NOT 3D, NOT claymation, NOT photographic, NOT heavy black outlines, NOT bright cartoon."*

## Hierarchy & Emphasis

- **Size + weight** carry hierarchy first: a 30–48px bold numeral is always the loudest thing in a card.
- **Coral** is reserved for moments of genuine emphasis — the active state, the primary CTA, the active progress fill. Using coral elsewhere dilutes its signal.
- **Muted-foreground gray** is the default voice for everything supporting — captions, helper text, axis labels, inactive icons. The eye reads black-coral first, then the gray supporting layer.
- **Tabular numerals** are mandatory anywhere numbers stack — stat grids, axis labels, time displays. The fixed-width grid is part of the visual order.
- **Soft shadows** signal interactivity / surface-ness; flat tonal fills signal grouping or low-emphasis. Don't shadow chips, badges, or input fields.

## Distinctive Details

1. **The colored shadow under the primary CTA.** Most shadows in the system are gray and faint; the CTA alone carries a \`rgba(255,107,80,0.25)\` glow that ties the button visually to its own color. It's the warmest single moment on any screen.
2. **The peach pill kicker inside the progress ring.** A small \`{rounded.full}\` \`{colors.accent-soft}\` capsule with uppercase tracked label, sitting just above the hero numeral. This stacked label-numeral-caption tower is the signature centerpiece treatment.
3. **The 2px-coral-on-peach selection state.** Selectable tiles reserve a 2px transparent border in their inactive state and swap fill + border together when active, so selection never causes a layout shift. The border is always \`{colors.primary}\`, never any other tone.

## Do's and Don'ts

### Do
- Use \`{colors.primary}\` sparingly — one CTA, the active tab, the active progress, focus rings. That's the budget per screen.
- Always pair coral fill with \`{colors.accent-soft}\` when building a "selected" surface — never coral fill against white.
- Use \`tabular-nums\` on every numeral that might be compared with another numeral.
- Stack 20px-radius white cards on the off-white page with the canonical 4/20 shadow — that's the default container in 95% of cases.
- Reserve a 2px transparent border on selectable tiles in their inactive state so the active variant doesn't shift layout.
- Render icons via the \`size\` prop, always in the filled variant unless the role specifically calls for a thinner stroke.

### Don't
- Don't use coral as a card background or a wide colored field.
- Don't introduce a third saturated brand color; the palette is monochrome + coral + peach + (rarely) one categorical tonal cousin.
- Don't apply box-shadows to chips, badges, inputs, or list rows — flat tonal fills only.
- Don't switch icon variants between active and inactive states — change color/opacity, not shape.
- Don't use Playfair Display in chrome or component labels; reserve any serif for explicitly editorial brief moments.
- Don't add lift, scale-up, or rotation effects — a 0.95 press scale is the only transform in the system.
- Don't crowd the bottom-of-screen content; reserve 80px tab bar + 24px content padding (\`pb-24\`) on every scrollable screen.
`,
}
