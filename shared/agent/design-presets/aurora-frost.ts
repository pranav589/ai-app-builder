import type { DesignPreset } from "./types"

export const auroraFrost: DesignPreset = {
  id: "aurora-frost",
  name: "Aurora Frost",
  mode: "dark",
  bestFor: "Dashboards, analytics, weather and data-heavy tools; frosted glass over aurora blobs",
  md: `---
version: 1
name: "Aurora Frost"
colors:
  primary: "#38BDF8"
  on-primary: "#0F172A"
  surface: "#0F172A"
  surface-alt: "#222A3A"
  surface-glass: "rgba(255,255,255,0.10)"
  surface-glass-strong: "rgba(56,189,248,0.20)"
  on-surface: "#FFFFFF"
  on-surface-variant: "rgba(255,255,255,0.60)"
  on-surface-muted: "rgba(255,255,255,0.40)"
  border-glass: "rgba(255,255,255,0.20)"
  border-glass-faint: "rgba(255,255,255,0.10)"
  border-accent: "rgba(56,189,248,0.30)"
  accent-soft: "#BAE6FD"
  atmos-blue: "#2563EB"
  atmos-cyan: "#06B6D4"
  atmos-indigo: "#6366F1"
  illus-cyan: "#67E8F9"
  illus-yellow: "#FACC15"
  illus-orange: "#FB923C"
  illus-green: "#4ADE80"
  illus-violet: "#C084FC"
  error: "#EF4444"
typography:
  display-lg:
    fontFamily: Manrope
    fontSize: 48px
    fontWeight: 300
    lineHeight: 1.0
    letterSpacing: -0.04em
  headline-lg:
    fontFamily: Manrope
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: -0.01em
  headline-md:
    fontFamily: Manrope
    fontSize: 20px
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: -0.005em
  headline-sm:
    fontFamily: Manrope
    fontSize: 18px
    fontWeight: 700
    lineHeight: 1.3
    letterSpacing: 0.02em
  body-md:
    fontFamily: Manrope
    fontSize: 14px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0em
  body-sm:
    fontFamily: Manrope
    fontSize: 13px
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: 0em
  label-md:
    fontFamily: Manrope
    fontSize: 14px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0em
  label-sm:
    fontFamily: Manrope
    fontSize: 12px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0em
  caption:
    fontFamily: Manrope
    fontSize: 12px
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: 0.01em
  micro-uppercase:
    fontFamily: Manrope
    fontSize: 10px
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: 0.02em
  numeral-xl:
    fontFamily: Manrope
    fontSize: 24px
    fontWeight: 700
    lineHeight: 1.0
    letterSpacing: -0.02em
rounded:
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 16px
  lg: 24px
  xl: 32px
  gutter: 24px
  card-padding: 20px
  card-padding-lg: 24px
  section-gap: 24px
icons:
  set: ionicons
  default_variant: outline
  active_variant: filled
  stroke_weight: 1.5px
  default_size: 24px
components:
  card:
    backgroundColor: "{colors.surface-glass}"
    borderColor: "{colors.border-glass-faint}"
    borderWidth: 1px
    boxShadow: "0 4px 16px 0 rgba(0,0,0,0.20)"
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding}"
    textColor: "{colors.on-surface}"
  card-accent:
    backgroundColor: "{colors.surface-glass-strong}"
    borderColor: "{colors.border-accent}"
    borderWidth: 1px
    boxShadow: "0 8px 32px 0 rgba(6,182,212,0.15)"
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding-lg}"
    textColor: "{colors.on-surface}"
  button-primary:
    backgroundColor: "linear-gradient(135deg, #22D3EE 0%, #2563EB 100%)"
    textColor: "{colors.on-surface}"
    typography: "{typography.label-md}"
    rounded: "{rounded.full}"
    height: 56px
    paddingX: 24px
    border: none
    boxShadow: "0 4px 15px rgba(6,182,212,0.40)"
  button-secondary:
    backgroundColor: "{colors.surface-glass}"
    textColor: "{colors.on-surface-variant}"
    typography: "{typography.label-md}"
    borderColor: "{colors.border-glass}"
    borderWidth: 1px
    rounded: "{rounded.md}"
    height: 56px
    paddingX: 16px
    boxShadow: none
  button-text:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.label-sm}"
    border: none
    boxShadow: none
    rounded: "{rounded.sm}"
    paddingX: 4px
    paddingY: 4px
  button-icon-glass:
    backgroundColor: "{colors.surface-glass}"
    textColor: "{colors.on-surface}"
    borderColor: "{colors.border-glass}"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.full}"
    size: 40px
    iconSize: 24px
  input-text:
    backgroundColor: "{colors.surface-glass}"
    textColor: "{colors.on-surface}"
    typography: "{typography.body-md}"
    borderColor: "{colors.border-glass}"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.md}"
    paddingX: 16px
    paddingY: 16px
    focusRingColor: "rgba(56,189,248,0.50)"
  chip:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface-muted}"
    typography: "{typography.label-md}"
    border: none
    boxShadow: none
    rounded: "{rounded.md}"
    paddingX: 16px
    paddingY: 8px
  chip-active:
    backgroundColor: "rgba(56,189,248,0.20)"
    textColor: "{colors.primary}"
    typography: "{typography.label-md}"
    borderColor: "{colors.border-accent}"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.md}"
    paddingX: 16px
    paddingY: 8px
  badge-pill:
    backgroundColor: "rgba(56,189,248,0.20)"
    textColor: "{colors.accent-soft}"
    typography: "{typography.label-sm}"
    border: none
    boxShadow: none
    rounded: "{rounded.sm}"
    paddingX: 8px
    paddingY: 4px
  badge-circle:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label-sm}"
    border: none
    boxShadow: none
    rounded: "{rounded.full}"
    size: 4px
  list-row:
    backgroundColor: "{colors.surface-glass}"
    borderColor: "{colors.border-glass-faint}"
    borderWidth: 1px
    boxShadow: none
    rounded: "{rounded.lg}"
    padding: "{spacing.card-padding}"
    textColor: "{colors.on-surface}"
  progress-bar:
    backgroundColor: "rgba(255,255,255,0.10)"
    rounded: "{rounded.full}"
    height: 12px
    border: none
    boxShadow: none
  progress-ring:
    backgroundColor: "transparent"
    border: none
    boxShadow: none
    size: 96px
  top-app-bar:
    backgroundColor: "transparent"
    textColor: "{colors.on-surface}"
    typography: "{typography.headline-md}"
    border: none
    boxShadow: none
    height: 48px
    paddingX: "{spacing.gutter}"
  tab-bar:
    backgroundColor: "{colors.surface-glass}"
    borderColor: "{colors.border-glass}"
    borderWidth: 1px
    boxShadow: "0 8px 32px 0 rgba(0,0,0,0.30)"
    rounded: "{rounded.lg}"
    height: 64px
    paddingX: 8px
  tab-item-active:
    backgroundColor: "transparent"
    textColor: "{colors.primary}"
    typography: "{typography.micro-uppercase}"
    border: none
    boxShadow: none
    iconSize: 24px
  tab-item-inactive:
    backgroundColor: "transparent"
    textColor: "rgba(255,255,255,0.50)"
    typography: "{typography.micro-uppercase}"
    border: none
    boxShadow: none
    iconSize: 24px
  fab-center:
    backgroundColor: "linear-gradient(135deg, #22D3EE 0%, #2563EB 100%)"
    textColor: "{colors.on-surface}"
    borderColor: "rgba(15,23,42,0.80)"
    borderWidth: 4px
    boxShadow: "0 4px 15px rgba(6,182,212,0.40)"
    rounded: "{rounded.full}"
    size: 56px
    iconSize: 24px
---

# Aurora Frost

## Overview

**Deep-night frosted glass over a glowing aurora.** This aesthetic stacks translucent white-tinted surfaces on a near-black slate background, then floods the negative space behind them with soft, oversized color blooms — saturated cyans, electric blues, atmospheric indigos. Every chrome surface is a pane of frosted glass: blurred (BlurView), hairline-bordered, slightly luminous.

The mood is **cool, technical, and atmospheric** — adjacent to a high-end dashboard or a futuristic operations console. Type is geometric sans (Manrope) with confident bold weights and one signature ultra-light display moment for hero numerals. Color is restrained on chrome (white-on-slate) and saturated only at moments that demand attention — the active tab dot, a primary CTA, the accented hero card.

The signature move: **layered translucency**. A single screen has 3–4 distinct glass tiers (faint white wash, mid-strength glass, accent-tinted glass, gradient FAB). Each tier reads as a different "depth" of the same material.

## Colors

This is a **dark-mode-only** aesthetic. Light mode does not exist here — the depth model assumes a dark base.

**Atmospheric base layer** (always behind everything): the page surface is \`{colors.surface}\` (a near-black slate \`#0F172A\`), but it is never seen flat. It's overlaid with a top-down vignette (slate-800 → transparent) and 2–3 oversized blurred color blobs (\`{colors.atmos-blue}\`, \`{colors.atmos-cyan}\`, \`{colors.atmos-indigo}\` at 10–30% opacity, blur radius 80–100px). These blobs are NOT decoration — they are the depth field that the glass surfaces refract.

**Chrome glass tiers** (translucent white over the atmospheric layer):
- \`{colors.surface-glass}\` (white at 10%) — the default card / list-row / nav fill
- \`{colors.surface-glass-strong}\` (cyan at 20%) — the featured / hero card variant
- \`{colors.border-glass}\` (white at 20%) and \`{colors.border-glass-faint}\` (white at 10%) — the hairline that defines every glass edge

**Foreground type tiers** on glass:
- \`{colors.on-surface}\` (full white) — primary content, numerals, headings
- \`{colors.on-surface-variant}\` (white at 60%) — body, secondary labels
- \`{colors.on-surface-muted}\` (white at 40%) — metadata, tertiary, inactive nav

**Brand accent**: \`{colors.primary}\` (electric cyan \`#38BDF8\`) reserved exclusively for active state, primary CTA gradient stop, focus rings, and active-tab indicator. Never used as a card background — when cyan is the fill, it's at 20% alpha (\`{colors.surface-glass-strong}\`), never solid.

**Semantic / categorical accents** (used inside icons and small inline marks): \`{colors.illus-yellow}\` (sunshine), \`{colors.illus-orange}\` (heat / UV warm side), \`{colors.illus-green}\` (positive / safe), \`{colors.illus-violet}\` (specialty). These are categorical signal colors only — they never bleed into chrome (no green cards, no orange buttons).

**Hard palette boundary**: the atmospheric blob colors (\`atmos-*\`) live exclusively behind the glass; they are never used as a foreground or fill on a component. The \`illus-*\` colors live exclusively as icon tints and never as backgrounds. The brand \`primary\` is the only saturated color allowed on a foreground role.

## Typography

The system runs on **Manrope** (Google Fonts) at three weight tiers: 300 (one signature display moment), 500/600 (body and labels), 700 (headings, bold numerals). Playfair Display and JetBrains Mono are loaded but unused in chrome — treat them as available for one-off editorial moments only.

Typography is **tight, geometric, and confident**. Most type sits at slightly negative tracking (\`-0.005em\` to \`-0.04em\`) to feel modern and dense. The exception is \`{typography.micro-uppercase}\` (tab labels, tiny meta-kickers) which uses positive tracking (\`+0.02em\`) to compensate for small size.

Role guide:
- \`{typography.display-lg}\` (48px / 300 / -0.04em) — hero numeric display. Used for the large featured number on a primary screen. Its **light weight is non-negotiable** — it's the aesthetic's signature contrast against everything else being bold.
- \`{typography.headline-lg}\` (24px / 700) — primary screen titles
- \`{typography.headline-md}\` (20px / 700) — featured card titles, prominent inline headings
- \`{typography.headline-sm}\` (18px / 700 / +0.02em) — section anchor (top-bar centered title with optional subtitle below)
- \`{typography.numeral-xl}\` (24px / 700) — bold compact numerals on metric tiles and list rows
- \`{typography.body-md}\` / \`{typography.body-sm}\` — paragraph and inline body
- \`{typography.label-md}\` / \`{typography.label-sm}\` — buttons, chips, list-row meta
- \`{typography.caption}\` — supporting captions under metrics
- \`{typography.micro-uppercase}\` (10px / 600 / +0.02em / uppercase) — tab labels, tiny status kickers like "GOOD" / "MODERATE"

Weight rule of thumb: **bold (700) is the workhorse for any anchoring text; light (300) is reserved for the single hero numeric on a screen; everything in between is 500–600**.

## Spacing & Layout

**Density: balanced-airy.** Cards have generous internal padding (\`{spacing.card-padding}\` = 20px, or 24px on featured cards). Between sections, expect \`{spacing.section-gap}\` (24px). Side gutter is \`{spacing.gutter}\` (24px) — content never touches the screen edge.

The layout breathes around its glass panels. Stacked cards sit ~12–16px apart vertically (\`{spacing.md}\`). Inside a card, icon-to-text gap is typically \`{spacing.sm}\` (8px). Horizontally scrolled rails use \`{spacing.sm}\`–\`{spacing.md}\` between tiles and bleed past the gutter (negative horizontal margin of 24px with matching content padding) so the last visible tile teases off the edge.

The bottom tab bar floats with \`{spacing.md}\` (16px) inset from all three bottom edges — it is never flush to the screen.

## Elevation & Depth

Depth here is conveyed by **translucency tiers and atmospheric blur**, not traditional shadow ramps. The hierarchy:

1. **Tier 0 — atmospheric**: blurred color blobs behind everything. No surface, just light.
2. **Tier 1 — faint glass** (white 5% fill + white 10% border): default cards, list rows, secondary surfaces.
3. **Tier 2 — mid glass** (white 10% fill + white 20% border): nav chrome, icon buttons, inputs, the bottom tab bar.
4. **Tier 3 — accent glass** (cyan tint at 20% + cyan border at 30%): the one featured / "primary" card on a screen, plus active chips and active-state pills.
5. **Tier 4 — solid gradient**: the floating FAB. The only fully opaque surface on the screen, intentionally pushing forward.

Box-shadows exist but are subtle and used to accent specific tiers:
- Default card: \`0 4px 16px rgba(0,0,0,0.20)\` — barely there, settles the glass on the field
- Featured/accent card: \`0 8px 32px rgba(6,182,212,0.15)\` — cyan-tinted glow consistent with the tier
- Tab bar: \`0 8px 32px rgba(0,0,0,0.30)\` — pronounced under-shadow because it floats
- FAB: \`0 4px 15px rgba(6,182,212,0.40)\` — saturated cyan glow

Blur is mandatory on every glass surface (\`BlurView\` intensity 30 for default, 50 for hero/nav). Without it, the aesthetic collapses.

## Shapes

The shape vocabulary is **softly geometric** — generous rounding everywhere, no sharp corners.

- \`{rounded.sm}\` (8px) — small inline marks: badge-pills, tiny progress bars, micro chips
- \`{rounded.md}\` (16px) — inputs, segmented controls, secondary buttons
- \`{rounded.lg}\` (24px) — the dominant card / list-row radius. Most surfaces sit here.
- \`{rounded.xl}\` (32px) — extra-large hero cards (rare; used when a card is screen-dominant)
- \`{rounded.full}\` — every pill: primary CTA, icon buttons, FAB, active-tab dot, progress bars

Rule: **interactive elements with text are pills (fully rounded); container surfaces are \`{rounded.lg}\` (24px)**. There is no use of square or low-radius (\`{rounded.sm}\` 8px and below) on a primary surface — only on inline accents.

## Components

### card

The default surface. Faint white glass on the atmospheric field.

\`\`\`tsx
<BlurView intensity={40} tint="dark" style={{ borderRadius: 24, backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.15)", padding: 20, boxShadow: "0 10px 15px rgba(0,0,0,0.10)", overflow: "hidden" }}>
  <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 }}>
    <Ionicons name="[icon-name]" size={20} color="#4ADE80" />
    <Text style={{ fontSize: 14, fontWeight: "500", color: "rgba(255,255,255,0.80)" }}>[Card title]</Text>
  </View>
  <Text style={{ color: "#FFFFFF" }}>[Card body]</Text>
</BlurView>
\`\`\`

### card-accent

The "this is the most important card on this screen" variant. Cyan-tinted glass + cyan border + cyan glow.

\`\`\`tsx
<BlurView intensity={50} tint="dark" style={{ borderRadius: 24, borderWidth: 1, borderColor: "rgba(34,211,238,0.30)", padding: 24, boxShadow: "0 8px 32px 0 rgba(6,182,212,0.15)", overflow: "hidden" }}>
  <LinearGradient colors={["rgba(6,182,212,0.20)", "rgba(37,99,235,0.20)"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "flex-start" }}>
    <View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 4 }}>
        <Ionicons name="[icon-name]" size={20} color="#22D3EE" />
        <Text style={{ fontSize: 20, fontWeight: "700", color: "#FFFFFF" }}>[Title]</Text>
      </View>
      <Text style={{ color: "rgba(207,250,254,0.70)", fontSize: 14 }}>[Subtitle]</Text>
    </View>
    <Ionicons name="[icon-name]" size={40} color="#67E8F9" style={{ textShadowColor: "rgba(103,232,249,0.5)", textShadowRadius: 10 }} />
  </View>
  <View style={{ marginTop: 24, flexDirection: "row", alignItems: "flex-end", justifyContent: "space-between" }}>
    <View>
      <Text style={{ fontSize: 48, fontWeight: "300", letterSpacing: -2.4, color: "#FFFFFF" }}>[Value]</Text>
      <Text style={{ fontSize: 14, color: "#CFFAFE", marginTop: 4, fontWeight: "500" }}>[Caption]</Text>
    </View>
  </View>
</BlurView>
\`\`\`

Note the **glow on the featured icon** — a text shadow of \`rgba(103,232,249,0.5)\` at 10px blur is a recurring signature for "important" inline icons. Use sparingly, only on hero-card icons.

### button-primary

The cyan→blue gradient pill. Reserved for one-per-screen primary CTAs.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ height: 56, paddingHorizontal: 24, borderRadius: 9999, overflow: "hidden", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 15px rgba(6,182,212,0.40)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <LinearGradient colors={["#22D3EE", "#2563EB"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
  <Text style={{ color: "#FFFFFF", fontWeight: "600", fontSize: 14 }}>[Action label]</Text>
</Pressable>
\`\`\`

### button-secondary

Glass pill / rounded button.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ height: 56, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.20)", alignItems: "center", justifyContent: "center", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <Text style={{ color: "rgba(255,255,255,0.80)", fontWeight: "600", fontSize: 14 }}>[Action label]</Text>
</Pressable>
\`\`\`

### button-text

Subtle inline cyan link.

\`\`\`tsx
<Pressable><Text style={{ color: "#67E8F9", fontSize: 14, fontWeight: "600" }}>[See all]</Text></Pressable>
\`\`\`

### button-icon-glass

Round glass pill for icon-only chrome buttons (top-bar back/menu, overflow). Universal in this aesthetic.

\`\`\`tsx
<Pressable style={({ pressed }) => ({ padding: 8, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.20)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
  <Ionicons name="[icon-name]-outline" size={24} color="#FFFFFF" />
</Pressable>
\`\`\`

### input-text

Glass input with leading icon convention and cyan focus ring.

\`\`\`tsx
<View style={{ justifyContent: "center" }}>
  <Ionicons name="search-outline" size={20} color="rgba(255,255,255,0.60)" style={{ position: "absolute", left: 16, zIndex: 20 }} />
  <TextInput
    placeholder="[Placeholder text]"
    placeholderTextColor="rgba(255,255,255,0.40)"
    style={{ backgroundColor: "rgba(255,255,255,0.10)", borderWidth: focused ? 2 : 1, borderColor: focused ? "rgba(6,182,212,0.50)" : "rgba(255,255,255,0.20)", borderRadius: 16, paddingVertical: 16, paddingLeft: 48, paddingRight: 16, color: "#FFFFFF" }}
    onFocus={() => setFocused(true)}
    onBlur={() => setFocused(false)}
  />
</View>
\`\`\`

### chip / chip-active (segmented control)

Chips here appear as a segmented control inside a glass tray — not as standalone tags. Active = cyan-tinted glass + cyan text + cyan-30 border.

\`\`\`tsx
<View style={{ flexDirection: "row", padding: 4, backgroundColor: "rgba(255,255,255,0.05)", borderWidth: 1, borderColor: "rgba(255,255,255,0.10)", borderRadius: 16 }}>
  <Pressable style={{ flex: 1, paddingVertical: 8, borderRadius: 12, backgroundColor: "rgba(6,182,212,0.20)", borderWidth: 1, borderColor: "rgba(34,211,238,0.20)", alignItems: "center" }}>
    <Text style={{ fontSize: 14, fontWeight: "600", color: "#22D3EE" }}>[Active]</Text>
  </Pressable>
  <Pressable style={{ flex: 1, paddingVertical: 8, borderRadius: 12, alignItems: "center" }}>
    <Text style={{ fontSize: 14, fontWeight: "600", color: "rgba(255,255,255,0.40)" }}>[Inactive]</Text>
  </Pressable>
</View>
\`\`\`

### badge-pill

A tiny tinted-glass pill used to label scope ("Next Nh", "New", a category).

\`\`\`tsx
<Text style={{ fontSize: 12, fontWeight: "700", backgroundColor: "rgba(59,130,246,0.20)", color: "#BFDBFE", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, overflow: "hidden" }}>[Scope]</Text>
\`\`\`

### badge-circle

A 4px solid cyan dot — the active-tab marker. That's its primary role; don't use it for counts in this aesthetic.

\`\`\`tsx
<View style={{ width: 4, height: 4, backgroundColor: "#22D3EE", borderRadius: 9999 }} />
\`\`\`

### list-row

A glass row, often as a stack of "items" on a list screen. Identical surface to \`card\` but typically wider with a horizontal layout inside.

\`\`\`tsx
<BlurView intensity={40} tint="dark" style={{ borderRadius: 24, backgroundColor: "rgba(255,255,255,0.05)", borderWidth: 1, borderColor: "rgba(255,255,255,0.10)", padding: 20, overflow: "hidden" }}>
  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
    <View>
      <Text style={{ fontSize: 20, fontWeight: "700", color: "#FFFFFF" }}>[Title]</Text>
      <Text style={{ color: "rgba(255,255,255,0.40)", fontSize: 12, marginTop: 4 }}>[Subtitle]</Text>
    </View>
    <View style={{ alignItems: "flex-end" }}>
      <Ionicons name="[icon-name]" size={32} color="rgba(255,255,255,0.60)" />
      <Text style={{ fontSize: 24, fontWeight: "700", marginTop: 4, color: "#FFFFFF" }}>[Value]</Text>
    </View>
  </View>
</BlurView>
\`\`\`

**Tonal recipe for "featured" list row**: render a \`list-row\` with the \`card-accent\` surface treatment (cyan-tinted gradient + cyan border) when one row in a list deserves emphasis. The implementer composes — no separate component.

### progress-bar

A thin pill rail with a gradient fill. Use cyan for accent, multi-stop (green→yellow→orange) for graded scales.

\`\`\`tsx
<View style={{ width: "100%", height: 12, backgroundColor: "rgba(255,255,255,0.10)", borderRadius: 9999, overflow: "hidden" }}>
  <LinearGradient colors={["#4ADE80", "#FACC15", "#F97316"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={{ height: "100%", width: "33%", borderRadius: 9999 }} />
</View>
\`\`\`

### progress-ring

A circular SVG ring inside a 96px frame, with centered numeral + uppercase status caption inside.

\`\`\`tsx
<View style={{ width: 96, height: 96, alignItems: "center", justifyContent: "center" }}>
  <Svg width={96} height={96} viewBox="0 0 100 100" style={{ position: "absolute", transform: [{ rotate: "-90deg" }] }}>
    <Circle r={42} cx={50} cy={50} fill="none" stroke="rgba(255,255,255,0.10)" strokeWidth={6} />
    <Circle r={42} cx={50} cy={50} fill="none" stroke="#4ADE80" strokeWidth={6} strokeLinecap="round" strokeDasharray="264" strokeDashoffset={100} />
  </Svg>
  <View style={{ alignItems: "center", zIndex: 10 }}>
    <Text style={{ fontSize: 24, fontWeight: "700", color: "#FFFFFF" }}>[Value]</Text>
    <Text style={{ fontSize: 10, color: "#86EFAC", fontWeight: "600", textTransform: "uppercase", letterSpacing: 0.5 }}>[Status]</Text>
  </View>
</View>
\`\`\`

### top-app-bar

Transparent (sits over the atmospheric layer); a centered title-with-subtitle stack flanked by two glass icon buttons.

\`\`\`tsx
<View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
  <Pressable style={({ pressed }) => ({ padding: 8, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.20)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
    <Ionicons name="arrow-back" size={24} color="#FFFFFF" />
  </Pressable>
  <View style={{ alignItems: "center" }}>
    <Text style={{ fontSize: 18, fontWeight: "700", letterSpacing: 0.5, color: "#FFFFFF" }}>[Screen title]</Text>
    <Text style={{ fontSize: 12, color: "rgba(255,255,255,0.50)", letterSpacing: 0.6 }}>[Subtitle / meta]</Text>
  </View>
  <Pressable style={({ pressed }) => ({ padding: 8, borderRadius: 9999, backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.20)", transform: [{ scale: pressed ? 0.95 : 1 }] })}>
    <Ionicons name="ellipsis-horizontal" size={24} color="#FFFFFF" />
  </Pressable>
</View>
\`\`\`

When a screen has no back action (top-level), the left button is omitted and the title left-aligns as \`{typography.headline-lg}\`.

### tab-bar (floating glass with center FAB)

The bottom navigation is a **signature element**: a floating glass pill housing 4 tab items + a raised gradient FAB protruding above its center. The FAB's bottom-edge ring is 4px of \`surface\` color, which makes it appear notched into the bar.

\`\`\`tsx
<View style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: 16, zIndex: 50 }}>
  <BlurView intensity={50} tint="dark" style={{ backgroundColor: "rgba(255,255,255,0.10)", borderWidth: 1, borderColor: "rgba(255,255,255,0.20)", borderRadius: 24, height: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-around", paddingHorizontal: 8, boxShadow: "0 8px 32px 0 rgba(0,0,0,0.30)" }}>
    {/* inactive tab */}
    <Pressable style={{ width: 56, height: "100%", alignItems: "center", justifyContent: "center", gap: 4 }}>
      <Ionicons name="[icon-name]-outline" size={24} color="rgba(255,255,255,0.50)" />
    </Pressable>
    {/* inactive tab */}
    <Pressable style={{ width: 56, height: "100%", alignItems: "center", justifyContent: "center", gap: 4 }}>
      <Ionicons name="[icon-name]-outline" size={24} color="rgba(255,255,255,0.50)" />
    </Pressable>
    {/* center FAB */}
    <Pressable style={{ alignItems: "center", justifyContent: "center", marginTop: -32 }}>
      <LinearGradient colors={["#22D3EE", "#2563EB"]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={{ width: 56, height: 56, borderRadius: 9999, alignItems: "center", justifyContent: "center", borderWidth: 4, borderColor: "rgba(30,27,75,0.80)", boxShadow: "0 4px 15px rgba(6,182,212,0.40)" }}>
        <Ionicons name="add-circle" size={24} color="#FFFFFF" />
      </LinearGradient>
    </Pressable>
    {/* active tab */}
    <Pressable style={{ width: 56, height: "100%", alignItems: "center", justifyContent: "center", gap: 4 }}>
      <Ionicons name="[icon-name]" size={24} color="#22D3EE" />
      <View style={{ width: 4, height: 4, backgroundColor: "#22D3EE", borderRadius: 9999 }} />
    </Pressable>
    {/* inactive tab */}
    <Pressable style={{ width: 56, height: "100%", alignItems: "center", justifyContent: "center", gap: 4 }}>
      <Ionicons name="[icon-name]-outline" size={24} color="rgba(255,255,255,0.50)" />
    </Pressable>
  </BlurView>
</View>
\`\`\`

Active tab convention: switch icon variant from outline → filled, switch color to \`#22D3EE\`, and add a 4px solid cyan dot below the icon.

### Composition recipes (not components)

- **Metric tile** (small square card with icon + ring or bar + numeric value + caption): compose from \`card\` + a \`progress-ring\` or \`progress-bar\` + a centered numeral block. Don't add a \`metric-tile\` component — the interesting decisions are already in the primitives.
- **Hourly / horizontal scroll rail of mini-tiles**: compose by repeating a vertical 80px-wide pill (16px radius, white 5% fill, white 10% border for inactive; \`#06B6D4\` at 30% fill with \`#22D3EE\` at 30% border for the active "now" one) inside a horizontal \`ScrollView\` that bleeds beyond the gutter (negative horizontal margin of 24px with matching content padding).
- **Bar chart row** (paired vertical bars with labels below): each bar is a \`View\` with a translucent color fill and rounded top corners (\`{rounded.lg}\`) whose height encodes the value; the label sits below in \`body-sm\` at white 50%. Heights step down in a clear visual rhythm.
- **Day-row in a vertical list**: a \`list-row\` whose internal layout is \`[day-label, weather-icon] · [condition-word] · [high °, low °]\`, with high in full white and low in white at 30%. Featured ("today") row gets the \`card-accent\` treatment plus a 3-column metric strip below a \`border-t white-10% border\` divider.

### Tonal recipes

- For a low-attention secondary action, render \`button-secondary\` with a white 5% fill instead of white 10% and a dashed white 20% border — this becomes the "add new" CTA pattern.
- For a destructive action, swap the gradient on \`button-primary\` for solid \`{colors.error}\` with no glow.
- For a success/info badge, swap \`badge-pill\`'s \`#3B82F6\` 20% fill and \`#BFDBFE\` text for a \`#22C55E\` 20% fill and \`#BBF7D0\` text, etc., keeping the same shape, padding, and weight.

## Iconography

**Set: Ionicons (\`@expo/vector-icons\`).** Its rounded geometric construction matches Manrope's geometric feel and the soft 24px corner radii of the surfaces. Don't substitute another set — proportions and terminals will clash.

**Variant convention**:
- **Inactive / chrome / passive icons** → outline variant (\`home-outline\`, \`settings-outline\`)
- **Active state, hero / featured icons, semantically-colored small accents** → filled variant (\`home\`, \`rainy\`)
- The active-state switch is **always** outline → filled paired with a color shift to \`#22D3EE\`

**Sizes**:
- 12–14px — inline-with-meta-text accent icons
- 16–20px — small icons inside inputs, list-row corners, status icons
- 24px — the default chrome size: tab-bar items, top-bar buttons, list-row leading icons
- 32px — featured icons inside cards (weather hero, day-row condition)
- 40px — the single largest icon on a hero card

**Categorical color tints** for inline icons: cyan (\`#67E8F9 at 400% text\`) for primary/highlight, yellow/orange (\`#FACC15 text\`, \`#FB923C text\`) for warm/sun, green (\`#4ADE80 text\`) for positive/safe, white at varying opacities for chrome-default. Tint is applied via the icon's \`color\` prop.

**Glow technique**: any "hero" icon inside an accent card may receive \`glow (boxShadow "0 0 10px rgba(103,232,249,0.5)")\` to bloom against the glass. Use only for the largest icon on a featured surface, never on chrome.

## Illustration & Imagery

**Note**: no source images were present. This section is *inferred* from the aesthetic's type, color, and shape language — treat as a starting point, not ground truth. If a future round of extraction includes images, this section should be replaced with extracted values.

- **Style / Technique**: soft 3D glass-volumetric icons or low-poly soft-render shapes — semi-transparent, gently lit, with subtle inner glow consistent with the chrome glass tiers. Alternatively (when a single illustration is needed), a flat-vector silhouette in saturated cyan/violet gradient over a blurred-blob background. NOT photographic, NOT hand-drawn, NOT cartoon-character-driven.
- **Palette**: limited to 2–4 colors per illustration drawn from \`{colors.illus-cyan}\`, \`{colors.illus-yellow}\`, \`{colors.illus-orange}\`, \`{colors.illus-violet}\`, plus the atmospheric blues. Saturation is medium-high; everything reads as "lit from within." No earth tones, no muted pastels, no warm beige.
- **Edge treatment**: no hard outlines. Forms are defined by the gradient or the inner highlight, not a stroke. If an outline is necessary, use a 1px hairline at \`{colors.border-glass}\`.
- **Shading & light**: soft gradient shading with a clear single light direction (top-right). Highlights are bloomy / glowy rather than hard specular. Suggested treatment: emulate the 10px glow already used on icons.
- **Composition & framing**: subject centered or slightly off-center, sitting inside abundant negative space. Subject occupies ~40–60% of the frame. Bleed to edges only in hero contexts.
- **Background within the illustration**: transparent — the illustration sits on the page's atmospheric layer (the glass card surface or the blurred-blob field). Never a solid color background under the subject.
- **Container styling**: place inside a standard \`card\` (24px radius, white 10% fill, BlurView, white 15% border, 20px padding) — no special illustration frame. For full-width hero illustrations, drop the border and let the illustration bleed within 24px padding.
- **Treatment on the image**: \`contentFit="contain"\` (preserve subject); no \`mix-blend-mode\`; opacity 100%; no filter. The illustration must look the same as it would on a transparent canvas.
- **Box-shadow on the image / frame**: none on the image itself (the surrounding card carries the shadow). If standalone-floated, an optional \`boxShadow: "0 0 20px rgba(56,189,248,0.30)"\` glow echoes the cyan glow language.
- **Aspect ratio rule**: prefer square (1:1) for inline tile illustrations; 4:3 or 16:9 for hero band illustrations. Preserve source ratio — do not crop.
- **Anti-references**: NOT photographic, NOT hand-drawn, NOT watercolor, NOT claymation, NOT pastel, NOT warm/earthy, NOT cartoon mascot, NOT line-art-only.
- **Style recipe prompt**:

  > *Soft 3D volumetric icon of [SUBJECT], rendered in translucent glass-like material with gentle internal glow, lit from upper-right with bloomy soft highlights. Palette limited to electric cyan, deep blue, and one warm accent (yellow or orange) at most; saturation medium-high; no hard outlines, edges defined by gradient and highlight. Centered with generous negative space, transparent background. Cool, technical, atmospheric mood — like a futuristic dashboard icon. Not photographic, not pastel, not cartoon, not hand-drawn.*

## Hierarchy & Emphasis

Visual weight in this aesthetic is conveyed by:
1. **Tier upgrade** — moving a surface from faint glass → mid glass → accent glass is the loudest move on a screen. Use it once per screen at most.
2. **Saturation** — cyan is the only saturated foreground color. Anywhere it appears (CTA, active state, focus, primary numeral icon), it draws the eye first.
3. **Weight contrast** — a single \`display-lg\` light-300 numeral against everything else being bold creates an editorial focal point.
4. **Glow** — the cyan-tinted box shadow and the glow on hero icons.

Whisper-tier (metadata, helper captions) lives at white 40% to white 50%, often paired with \`{typography.caption}\` or \`{typography.micro-uppercase}\`. Never make metadata loud.

## Distinctive Details

1. **Atmospheric color blobs behind the chrome.** Every screen needs 2–3 oversized blurred radial gradients (cyan, blue, indigo at 10–30% opacity, blur 80–100px), positioned at screen corners and partially clipped. Without them, the glass has nothing to refract and the aesthetic reads flat.
2. **The notched FAB.** The center bottom-tab FAB has a 4px-wide ring in the page's surface color (\`#1E1B4B at 80% border\` or matching), making it appear cut into the floating tab bar. This is unique to this aesthetic — don't render the FAB as a flat floating circle without the notch.
3. **Glow drop-shadow on hero icons.** A 10px glow of \`rgba(103,232,249,0.5)\` (or matching color) on the single biggest icon inside an accent card. It's the smallest distinctive detail and it's what makes the design feel "lit" rather than just "translucent."

## Do's and Don'ts

### Do

- Always render glass surfaces with a \`BlurView\` (intensity 30 default, 50 for nav/hero). Blur is mandatory.
- Place 2–3 atmospheric color blobs behind the content on every screen.
- Use 24px as the default surface radius and fully rounded for every interactive pill.
- Pair cyan brand color with translucent backgrounds (20–30% alpha) — never solid cyan as a card fill.
- Switch icon variant from outline → filled for active state; pair with \`#22D3EE\`.
- Use the light-300 \`display-lg\` for at most one numeric value per screen — it's a precious moment.
- Keep all metadata at white 40%–50% — whispers stay whispers.

### Don't

- Don't use solid saturated colors as card backgrounds. Cyan, blue, green, orange, yellow ALL stay either as icon tints or as alpha-blended glass fills — never as a solid surface.
- Don't omit the blur on glass — it collapses to flat translucent rectangles and looks broken.
- Don't use the atmospheric blob colors (\`atmos-blue\`, \`atmos-cyan\`, \`atmos-indigo\`) as foreground fills — they live exclusively behind the glass.
- Don't pile on saturated colors. One screen has one accent card, one CTA, one active tab. Restraint is the look.
- Don't render the bottom tab FAB without the 4px surface-colored ring — the notch effect is signature.
- Don't use square or sharp corners. The smallest acceptable container radius is 16px on inputs/segments; everything else is 24px+.
- Don't introduce a light mode. The depth model assumes a dark base; ported to light, the glass tier system stops working.
- Don't use Playfair Display or JetBrains Mono in chrome — Manrope is the chrome typeface.
- Don't add character mascots or photographic imagery — the aesthetic is geometric/atmospheric, not narrative.
`,
}
