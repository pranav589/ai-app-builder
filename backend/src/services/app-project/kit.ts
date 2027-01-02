// The verified engine's component kit (Phase 7): a small, strictly-typed
// vocabulary of screen primitives so AI-written screens look consistent and
// stop re-deriving spacing/color boilerplate by hand. One real source file,
// used in three places:
//   - the device project: platformFiles() writes KIT_SOURCE to KIT_PATH,
//     alongside theme/index.tsx;
//   - the preview: KIT_PATH is a normal project file, so the existing
//     Sucrase-compiled module loader (preview-runtime/modules.ts
//     resolvePath) resolves "@/kit" to it like any other project file —
//     no separate preview shim needed, since the kit has no device-specific
//     behavior (unlike @/theme, which talks to a different storage key per
//     environment);
//   - the type checker: KIT_PATH is part of the same Workspace FileMap the
//     tsc gate already checks (lib/verify/gates/typecheck.ts), so it is
//     type-checked for free, no separate vendor/type-bundle entry needed.
//
// Adapted from poc/verified-code/src/sdk/kit.tsx: real theme tokens
// (@/theme's useTheme(), not the POC's own theme module) and real
// @expo/vector-icons Ionicons instead of unicode glyphs.
//
// Ownership: kit/** is platform-owned (lib/verify/ownership.ts isPlatformOwned);
// the AI imports from "@/kit" but never writes to it.

export const KIT_PATH = "kit/index.tsx"

export const KIT_SOURCE = `// Platform module: the screen component kit. Screens build their layout
// from these instead of raw View/Text boilerplate, so spacing, color and
// type scale stay consistent across the whole app. Import, never rewrite.
import * as React from "react"
import { ActivityIndicator, FlatList, Dimensions, Keyboard, Platform, Pressable, ScrollView, SectionList, Switch, Text as RNText, TextInput, useWindowDimensions, View, type ViewStyle } from "react-native"
import { useSafeAreaInsets } from "react-native-safe-area-context"
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from "react-native-reanimated"
import { Ionicons } from "@expo/vector-icons"
import { GlassView, isLiquidGlassAvailable } from "expo-glass-effect"
import { LinearGradient } from "expo-linear-gradient"
import { useTheme, type Theme } from "@/theme"
import { PressableScale, Skeleton, useMotion } from "@/motion"
import { STYLE } from "./style"
import { MAX_CONTENT_WIDTH, ScreenMarginContext, ScreenTopContext, TYPE, cornerOf, fitColumns, fontScaleCap, own, useFontsReady, useScreenMargin, useTokens, useWindowTop, weight, type Styled } from "./tokens"
import { FooterContext } from "./media"

export * from "./media"
export * from "./signature"
export { useLayout, useTokens, type Layout, type Tokens } from "./tokens"

// #region props
export type IconName = React.ComponentProps<typeof Ionicons>["name"]
/** "onPrimary": text or icons sitting on a primary-filled surface (a floating add button, a selected chip); "primary" there would be invisible. */
export type Tone = "default" | "muted" | "primary" | "onPrimary" | "success" | "warning" | "danger"
export type Space = keyof Theme["spacing"]

/** What is drawn behind a whole screen: edge to edge, up under the status bar, still while the content scrolls over it, and it takes no space and no touches. "glow": soft light in the theme's accent and primary colors falling from the top and fading into the background. Or your own element that fills its parent (a photo, a pattern). */
export type ScreenBackdrop = "glow" | React.ReactElement
/** Page container. Put one at the root of every screen that is not a list of records. Scrolls by default. Screen anatomy: header = the fixed top (back button, title, search field, filter chips), it never scrolls; the content below it is the one scrolling body, filling the remaining height; footer = the fixed bottom bar (a StickyCTA, a submit Button, a message composer), it rises with the keyboard and clears the home indicator, so never position it yourself. fab: the screen's one floating action (add, compose), drawn bottom-right on a primary circle (give text for an extended pill, e.g. "Sell"); the content gets bottom padding so nothing ends up under it, so never position a floating button yourself. dock: a persistent bar shared by the main screens (a mini audio player, a now-playing or cart bar); Screen docks it just above the tab bar with the screen margin on both sides and pads the content so nothing hides under it, so pass the element here and never position it yourself: the element is laid out in normal flow, so it has no position, left, right or bottom of its own (remove them if the component had any). scroll={false}: for a body that does not scroll (onboarding pages) or scrolls by itself; with padded={false} too the body is full-bleed, with no padding at all, under the status bar (a ParallaxScroll, a map). backdrop: the glow, gradient or picture behind the screen; never put one among the children, where it takes up room and gets the side margins. Never put a FlatList or SectionList inside a Screen: a list of records is a ListScreen. */
export type ScreenProps = { children?: React.ReactNode; scroll?: boolean; padded?: boolean; fab?: { icon: IconName; label: string; onPress: () => void; text?: string; testID?: string }; dock?: React.ReactNode; header?: React.ReactNode; footer?: React.ReactNode; backdrop?: ScreenBackdrop }
/** A screen whose body is a list of records (a collection from a data hook, messages, search results, a feed). The list is the only thing that scrolls and fills the height under header, so a title, SearchField and filter chips stay put while rows scroll under the fab, dock and footer (all work as in Screen, and so does backdrop). Pass data, or sections for rows grouped under sticky headings ({ title, data }); renderItem draws one row; keyExtractor returns the record id. empty: shown centred in the body when there are no rows. loading: skeleton rows in the body instead of rows (pass the data hook's isLoading). numColumns: a grid, a number of columns or "auto" to fit as many tiles of at least minTileWidth (default 160) as the phone is wide, so a grid is 1 column on a small phone and 2 on a big one. inverted: a chat, newest at the bottom (data newest first). ListHeaderComponent: content that should scroll away with the rows (a hero, a stat strip, a profile block). itemGap: space between rows. onRefresh with refreshing: pull to refresh. */
export type ListScreenProps<T> = {
  data?: T[]
  sections?: { title: string; data: T[] }[]
  renderItem: (item: T, index: number) => React.ReactElement
  keyExtractor: (item: T, index: number) => string
  header?: React.ReactNode
  footer?: React.ReactNode
  fab?: ScreenProps["fab"]
  dock?: React.ReactNode
  backdrop?: ScreenBackdrop
  padded?: boolean
  empty?: EmptyStateProps
  loading?: boolean
  numColumns?: number | "auto"
  minTileWidth?: number
  inverted?: boolean
  ListHeaderComponent?: React.ReactElement
  itemGap?: Space
  onRefresh?: () => void
  refreshing?: boolean
}
/** Vertical stack. */
export type StackProps = { children?: React.ReactNode; gap?: Space; align?: "start" | "center" | "end" | "stretch" }
/** Horizontal row. */
export type RowProps = { children?: React.ReactNode; gap?: Space; align?: "start" | "center" | "end"; justify?: "start" | "center" | "end" | "between"; wrap?: boolean }
/** largeTitle: a screen's one big title; title: a section-level title; heading: a block heading; body: 17pt text; callout: 15pt secondary text; caption: 13pt muted; label: 13pt semibold. */
export type TextProps = { children?: React.ReactNode; variant?: "largeTitle" | "title" | "heading" | "body" | "callout" | "caption" | "label"; tone?: Tone; align?: "left" | "center" | "right"; numberOfLines?: number }
/** Surface with padding and rounded corners. Pressable when onPress is set. variant: "elevated" (default, soft shadow), "outlined" (hairline border), "tinted" (soft primary fill, for a highlighted block). */
export type CardProps = { testID?: string; children?: React.ReactNode; onPress?: () => void; padding?: Space; variant?: "elevated" | "outlined" | "tinted" }
/** A floating surface over content (a mini player, a toolbar, a chip bar): Liquid Glass on iOS 26+, a solid themed surface with a hairline border everywhere else. Always use this instead of GlassView, which has no background on Android and older iOS, so the control would be invisible there. radius: "pill" for a capsule. Its children stack in a column; put a Row inside for a horizontal bar. */
export type GlassProps = { children?: React.ReactNode; padding?: Space; radius?: "md" | "lg" | "xl" | "pill" }
/** loading: a spinner replaces the icon and presses are ignored while a submit is in flight; keep the label so the button does not change width. */
export type ButtonProps = { testID?: string; label: string; onPress: () => void; variant?: "primary" | "secondary" | "ghost" | "danger"; icon?: IconName; disabled?: boolean; loading?: boolean; fullWidth?: boolean }
export type IconButtonProps = { testID?: string; icon: IconName; onPress: () => void; label: string; tone?: Tone }
export type ListItemProps = { testID?: string; title: string; subtitle?: string; leading?: React.ReactNode; trailing?: React.ReactNode; onPress?: () => void }
/** A labelled number. */
export type StatProps = { label: string; value: string | number; caption?: string; size?: "sm" | "lg"; tone?: Tone }
/** value is a fraction from 0 to 1. */
export type ProgressBarProps = { value: number; tone?: Tone }
/** A search box: magnifier icon, clear button, search key on the keyboard. The fixed-top search of a list screen: pass it in ListScreen's header. onSubmit runs when the search key is pressed. */
export type SearchFieldProps = { testID?: string; value: string; onChangeText: (text: string) => void; placeholder?: string; onSubmit?: () => void }
export type TextFieldProps = { testID?: string; label: string; value: string; onChangeText: (text: string) => void; placeholder?: string; keyboard?: "default" | "number" | "email"; multiline?: boolean }
export type ToggleProps = { testID?: string; label: string; value: boolean; onValueChange: (value: boolean) => void; description?: string }
/** A time of day, as "HH:mm" on the 24-hour clock (what a daily reminder takes). Hours and minutes are stepped, not typed. */
export type TimeFieldProps = { label: string; value: string; onChange: (time: string) => void }
export type EmptyStateProps = { title: string; message?: string; icon?: IconName; art?: React.ReactNode; action?: { label: string; onPress: () => void } }
export type BadgeProps = { label: string; tone?: Tone }
export type IconProps = { name: IconName; size?: number; tone?: Tone }
export type SectionProps = { title: string; children?: React.ReactNode; action?: { label: string; onPress: () => void } }
export type DividerProps = Record<string, never>
// #endregion props

function toneColor(tone: Tone | undefined, c: Theme["colors"]) {
  switch (tone) {
    case "muted": return c.textMuted
    case "primary": return c.primary
    case "onPrimary": return c.onPrimary
    case "success": return c.success
    case "warning": return c.warning
    case "danger": return c.danger
    default: return c.text
  }
}

const FILL = { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 } as const

// The color at an opacity. Fading to "transparent" instead would pass through grey on a phone: that is black at zero opacity.
const faded = (color: string, opacity: number) => (/^#[0-9a-f]{6}$/i.test(color) ? color + Math.round(opacity * 255).toString(16).padStart(2, "0") : "rgba(0,0,0,0)")

// Two washes that both run out inside the screen, so neither leaves an edge. Any stronger and muted text over them is hard to read. A light theme takes less, or it looks stained.
function Glow() {
  const t = useTheme()
  const { accent, primary } = t.colors
  const strength = t.dark ? 1 : 0.55
  return (
    <>
      <LinearGradient colors={[faded(accent, 0.3 * strength), faded(accent, 0.12 * strength), faded(accent, 0)]} locations={[0, 0.25, 0.6]} style={FILL} />
      <LinearGradient colors={[faded(primary, 0.24 * strength), faded(primary, 0)]} start={{ x: 1, y: 0 }} end={{ x: 0.3, y: 0.6 }} style={FILL} />
    </>
  )
}

type FrameOptions = Pick<ScreenProps, "fab" | "dock" | "header" | "footer" | "backdrop"> & { padded: boolean; fullBleed?: boolean; fill?: ViewStyle["backgroundColor"] }

// Lifts the screen by how far the keyboard covers it. Driven by the keyboard events, not by reanimated's keyboard hook: on Android it rewrites the activity's window insets and resets them whenever a screen unmounts, which doubled the native tab bar after a tab change.
// iOS never resizes the window, so the lift is the keyboard's height less how far the screen already ends above the bottom edge (floor). Not less the safe-area inset too: the footer gives that up while the keyboard is open, and taking it off twice left the footer under the keyboard. Android may resize the window (the tab bar then rides above the keyboard), so there the lift is measured: how far the screen's bottom edge still sits below the keyboard's top. Lifting by the height there double-counts and squeezes the screen to a sliver.
function KeyboardLift({ floor, navInset, onOpen, children }: { floor: number; navInset: number; onOpen: (open: boolean) => void; children: React.ReactNode }) {
  const lift = useSharedValue(0)
  const windowTop = useWindowTop()
  const ref = React.useRef<React.ComponentRef<typeof View>>(null)
  const keyboard = React.useRef<{ height: number } | null>(null)
  const android = Platform.OS === "android"
  // The keyboard's top edge in the window's own coordinates (below the status bar): Android reports its height above the navigation bar.
  const settle = React.useCallback(() => {
    const open = keyboard.current
    if (!open) return
    // Inside a tab the safe area grows by the keyboard while it is open: counting that too would lift the footer a whole keyboard too high.
    const navBar = navInset >= open.height ? navInset - open.height : navInset
    ref.current?.measureInWindow((_x, y, _w, h) => lift.set(withTiming(Math.max(0, y + h - (Dimensions.get("screen").height - windowTop - navBar - open.height)), { duration: 120 })))
  }, [lift, navInset, windowTop])
  React.useEffect(() => {
    const move = (to: number, duration: number) => lift.set(withTiming(to, { duration }))
    const show = Keyboard.addListener(android ? "keyboardDidShow" : "keyboardWillShow", (e) => {
      onOpen(true)
      if (android) {
        keyboard.current = { height: e.endCoordinates.height }
        settle()
      } else move(Math.max(0, e.endCoordinates.height - floor), e.duration || 250)
    })
    const hide = Keyboard.addListener(android ? "keyboardDidHide" : "keyboardWillHide", (e) => {
      onOpen(false)
      keyboard.current = null
      move(0, android ? 160 : e.duration || 250)
    })
    return () => {
      show.remove()
      hide.remove()
    }
  }, [android, floor, lift, onOpen, settle])
  // An app's own tab bar hides after the keyboard event and gives its height back, so what was measured on the event is out of date.
  React.useEffect(() => {
    if (android) settle()
  }, [android, settle])
  const style = useAnimatedStyle(() => ({ paddingBottom: lift.get() }), [lift])
  // The window resize lands after the keyboard event, so a layout pass is what says how much is still covered.
  return <Animated.View ref={ref} onLayout={android ? settle : undefined} style={[{ flex: 1 }, style]}>{children}</Animated.View>
}

// The frame every screen shares: a fixed header and footer around one body, with the floating action and dock laid over it. It hands back the padding the body's content needs so nothing ends up under them.
function useFrame({ padded, fullBleed = false, fill, fab, dock, header, footer, backdrop }: FrameOptions) {
  const t = useTheme()
  const k = useTokens()
  const insets = useSafeAreaInsets()
  const [dockHeight, setDockHeight] = React.useState(0)
  const [footerHeight, setFooterHeight] = React.useState(0)
  // How far the screen's bottom edge sits above the window's: the tab bar when the content stops where it starts, 0 when the content runs under it.
  const rootRef = React.useRef<React.ComponentRef<typeof View>>(null)
  const { height: windowHeight } = useWindowDimensions()
  const [below, setBelow] = React.useState(0)
  const measureBelow = () => rootRef.current?.measureInWindow((_x, y, _w, h) => setBelow(Math.max(0, windowHeight - (y + h))))
  const ready = useFontsReady()
  const margin = useScreenMargin()
  const base = padded ? margin : 0
  // The dock clears the tab bar by the inset the screen shares with it, wherever the platform puts the bar: some end the content above it (nothing to add), some run the content under it (the whole inset).
  // Everything that clears the bottom edge (the dock, the floating action, the list's end padding) uses this, never the raw inset: on Android the inset is the navigation bar, which the native tab bar already sits above, so the raw inset lifts them a bar too high.
  // While the keyboard is up it covers the home indicator or navigation bar, so there is nothing left to clear: keeping the inset would float the footer that far above the keyboard.
  const [keyboardOpen, setKeyboardOpen] = React.useState(false)
  const clearance = keyboardOpen ? 0 : Math.max(0, insets.bottom - below)
  // Room under the content for the dock and the floating action, so the last row stays reachable.
  const dockSpace = dock ? dockHeight + t.spacing.sm : 0
  // A full-bleed body (a ParallaxScroll, a map) handles the safe areas itself.
  const pad = {
    top: header ? t.spacing.sm : fullBleed ? 0 : base + insets.top,
    bottom: (fullBleed ? 0 : base + (footer ? 0 : clearance)) + (fab ? 88 : 0) + dockSpace,
  }

  // Android reports the keyboard above the navigation bar, iOS from the screen's edge.
  const navInset = insets.bottom

  const wrap = (body: React.ReactNode) => {
    const frame = (
      <View style={{ flex: 1, backgroundColor: fill ?? (backdrop ? undefined : t.colors.background) }}>
        {header ? <View style={{ paddingTop: t.spacing.lg + insets.top, paddingHorizontal: margin, paddingBottom: t.spacing.sm, gap: t.spacing.md }}>{header}</View> : null}
        {body}
        {footer ? (
          <FooterContext.Provider value={true}>
            <View onLayout={(e) => setFooterHeight(e.nativeEvent.layout.height)} style={{ paddingHorizontal: margin, paddingTop: t.spacing.md, paddingBottom: t.spacing.md + clearance, gap: t.spacing.md, backgroundColor: t.colors.surface, borderTopWidth: 1, borderColor: t.colors.border }}>
              {footer}
            </View>
          </FooterContext.Provider>
        ) : null}
        {dock ? (
          // minHeight on the dock: a component that still positions itself absolutely has no height in flow, and would sit outside its parent where touches never reach it.
          <View onLayout={(e) => setDockHeight(e.nativeEvent.layout.height)} style={{ position: "absolute", left: margin, right: margin, bottom: t.spacing.sm + (footer ? footerHeight : clearance), minHeight: 64 }}>
            {dock}
          </View>
        ) : null}
        {fab ? (
          // testID lets the layout gate find the button and flag a row control hidden under it.
          <View testID="kit-fab" pointerEvents="box-none" style={{ position: "absolute", right: margin, bottom: t.spacing.lg + (footer ? footerHeight : clearance) + dockSpace }}>
          <PressableScale
            testID={fab.testID}
            onPress={fab.onPress}
            accessibilityLabel={fab.label}
            style={{ minWidth: 56, height: 56, paddingHorizontal: fab.text ? t.spacing.xl : 0, borderRadius: t.radius.pill, backgroundColor: t.colors.primary, boxShadow: k.shadow.lg, flexDirection: "row", gap: t.spacing.sm, alignItems: "center", justifyContent: "center" }}
          >
            <Ionicons name={fab.icon} size={24} color={t.colors.onPrimary} />
            {fab.text ? <RNText style={[TYPE.body, { color: t.colors.onPrimary, ...weight("body", "600") }]}>{fab.text}</RNText> : null}
          </PressableScale>
          </View>
        ) : null}
      </View>
    )
    return (
      <ScreenMarginContext.Provider value={base}>
        <ScreenTopContext.Provider value={pad.top}>
          {/* Measured on a view the keyboard never resizes: measured on the lifted one, the clearance flips while the keyboard opens and the footer jumps. Android draws edge-to-edge and does not resize the window for the keyboard, so every native platform lifts the screen itself. */}
          <View ref={rootRef} onLayout={measureBelow} style={{ flex: 1 }}>
            {/* Outside the keyboard lift, so the light does not move while someone types. */}
            {backdrop ? <View testID="kit-backdrop" pointerEvents="none" style={{ ...FILL, overflow: "hidden", backgroundColor: t.colors.background }}>{backdrop === "glow" ? <Glow /> : backdrop}</View> : null}
            {Platform.OS === "web" ? frame : <KeyboardLift floor={below} navInset={navInset} onOpen={setKeyboardOpen}>{frame}</KeyboardLift>}
          </View>
        </ScreenTopContext.Provider>
      </ScreenMarginContext.Provider>
    )
  }
  return { ready, base, margin, pad, wrap }
}

// On a window wider than a phone the content stays phone-width and centred.
const CENTERED = { width: "100%", maxWidth: MAX_CONTENT_WIDTH, alignSelf: "center" } as const

export function Screen({ children, scroll = true, padded = true, fab, dock, header, footer, backdrop, style, ...rest }: ScreenProps & Styled) {
  const t = useTheme()
  const { backgroundColor: fill, ...box } = own(style).box
  const f = useFrame({ padded, fullBleed: !scroll && !padded, fill, fab, dock, header, footer, backdrop })
  // Hold the content back until the app's fonts are in, so no text flashes in the system font.
  if (!f.ready) return <View style={{ flex: 1, backgroundColor: t.colors.background }} />
  const content = { ...CENTERED, paddingTop: f.pad.top, paddingBottom: f.pad.bottom, paddingHorizontal: f.base, gap: t.spacing.lg, ...box }
  return f.wrap(
    scroll ? (
      <ScrollView {...rest} style={{ flex: 1 }} contentContainerStyle={content} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag">
        {children}
      </ScrollView>
    ) : (
      <View {...rest} style={[{ flex: 1 }, content]}>{children}</View>
    ),
  )
}

export function ListScreen<T>({ data, sections, renderItem, keyExtractor, header, footer, fab, dock, backdrop, padded = true, empty, loading = false, numColumns = 1, minTileWidth = 160, inverted = false, ListHeaderComponent, itemGap = "md", onRefresh, refreshing = false }: ListScreenProps<T>) {
  const t = useTheme()
  const f = useFrame({ padded, fab, dock, header, footer, backdrop })
  const { width: windowWidth } = useWindowDimensions()
  if (!f.ready) return <View style={{ flex: 1, backgroundColor: t.colors.background }} />
  const gap = t.spacing[itemGap]
  const inner = Math.min(windowWidth, MAX_CONTENT_WIDTH) - 2 * f.base
  const columns = numColumns === "auto" ? fitColumns(inner, minTileWidth, gap) : numColumns
  // A cell's width is capped, or the only tile on the last row (a search with one result) stretches across the screen.
  const cell = { flex: 1, maxWidth: (inner - gap * (columns - 1)) / columns }
  // An inverted list is drawn upside down, so its top padding is the visual bottom.
  const content = { ...CENTERED, flexGrow: 1, paddingHorizontal: f.base, paddingTop: inverted ? f.pad.bottom : f.pad.top, paddingBottom: inverted ? f.pad.top : f.pad.bottom }
  const placeholder = loading ? (
    <View style={{ gap }}>
      {[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} height={72} radius={t.radius.lg} />)}
    </View>
  ) : empty ? (
    <View style={{ flex: 1, justifyContent: "center" }}><EmptyState {...empty} /></View>
  ) : undefined
  const common = {
    style: { flex: 1 },
    contentContainerStyle: content,
    ListHeaderComponent,
    // Header content (a title, a hero, a section) would otherwise sit flush on the first row.
    ListHeaderComponentStyle: ListHeaderComponent ? { paddingBottom: Math.max(gap, t.spacing.md) } : undefined,
    ListEmptyComponent: placeholder,
    ItemSeparatorComponent: () => <View style={{ height: gap }} />,
    keyboardDismissMode: "on-drag" as const,
    keyboardShouldPersistTaps: "handled" as const,
    showsVerticalScrollIndicator: false,
    inverted,
    onRefresh,
    refreshing: onRefresh ? refreshing : undefined,
  }
  return f.wrap(
    sections ? (
      <SectionList
        {...common}
        sections={loading ? [] : sections}
        // A pinned heading needs a solid band to hide the rows behind it, which would cut a bar out of the backdrop.
        stickySectionHeadersEnabled={!backdrop}
        keyExtractor={keyExtractor}
        renderItem={({ item, index }) => renderItem(item, index)}
        renderSectionHeader={({ section }) => (
          // With padded={false} the rows are full-bleed and the screen pads its own; the heading is the kit's, so it keeps the screen margin itself.
          <View style={{ backgroundColor: backdrop ? undefined : t.colors.background, paddingTop: t.spacing.sm, paddingBottom: t.spacing.xs, paddingHorizontal: padded ? 0 : f.margin }}>
            <RNText style={[TYPE.heading, { color: t.colors.text }]}>{section.title}</RNText>
          </View>
        )}
      />
    ) : (
      <FlatList
        {...common}
        data={loading ? [] : data ?? []}
        keyExtractor={keyExtractor}
        // A FlatList cannot change its column count in place, so a new count remounts it.
        key={columns}
        numColumns={columns}
        columnWrapperStyle={columns > 1 ? { gap } : undefined}
        renderItem={({ item, index }) => (columns > 1 ? <View style={cell}>{renderItem(item, index)}</View> : renderItem(item, index))}
      />
    ),
  )
}

const ALIGN = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const
const JUSTIFY = { start: "flex-start", center: "center", end: "flex-end", between: "space-between" } as const

export function Stack({ children, gap = "md", align = "stretch", style, ...rest }: StackProps & Styled) {
  const t = useTheme()
  const { box } = own(style)
  return <View {...rest} style={[{ gap: t.spacing[gap], alignItems: ALIGN[align] }, box]}>{children}</View>
}

export function Row({ children, gap = "md", align = "center", justify = "start", wrap = false, style, ...rest }: RowProps & Styled) {
  const t = useTheme()
  const { box } = own(style)
  return (
    <View {...rest} style={[{ flexDirection: "row", gap: t.spacing[gap], alignItems: ALIGN[align], justifyContent: JUSTIFY[justify], flexWrap: wrap ? "wrap" : "nowrap" }, box]}>
      {children}
    </View>
  )
}

export function Text({ children, variant = "body", tone, align = "left", numberOfLines, style, ...rest }: TextProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style, variant === "largeTitle" || variant === "title" || variant === "heading" ? "heading" : "body")
  const color = toneColor(tone ?? (variant === "caption" ? "muted" : "default"), t.colors)
  return <RNText {...rest} numberOfLines={numberOfLines} maxFontSizeMultiplier={fontScaleCap(variant)} style={[TYPE[variant], { color, textAlign: align }, box, text]}>{children}</RNText>
}

export function Card({ children, onPress, padding = "lg", variant = "elevated", style, ...rest }: CardProps & Styled) {
  const t = useTheme()
  const { box } = own(style)
  const k = useTokens()
  // A shadow alone is invisible on a dark surface, so an elevated card there adds a faint lit edge; an outlined one keeps the full hairline.
  const look =
    variant === "tinted"
      ? { backgroundColor: t.colors.primarySoft }
      : variant === "outlined"
        ? { backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }
        : t.dark
          ? { backgroundColor: t.colors.surface, borderWidth: 1, borderColor: "rgba(255,255,255,0.07)", boxShadow: k.shadow.md }
          : { backgroundColor: t.colors.surface, boxShadow: k.shadow.md }
  const surface = [{ ...look, borderRadius: cornerOf(t, STYLE.radius.card), padding: t.spacing[padding], gap: t.spacing.sm }, box]
  if (onPress) return <PressableScale {...rest} haptic={false} onPress={onPress} style={surface}>{children}</PressableScale>
  return <View {...rest} style={surface}>{children}</View>
}

export function Glass({ children, padding = "sm", radius = "lg", style, ...rest }: GlassProps & Styled) {
  const t = useTheme()
  const { box } = own(style)
  const k = useTokens()
  const base = { borderRadius: t.radius[radius], padding: t.spacing[padding], overflow: "hidden", boxShadow: k.shadow.lg } as const
  if (isLiquidGlassAvailable()) return <GlassView {...rest} style={[base, box]}>{children}</GlassView>
  return <View {...rest} style={[base, { backgroundColor: t.colors.surface, borderWidth: 1, borderColor: t.colors.border }, box]}>{children}</View>
}

export function Button({ label, onPress, variant = "primary", icon, disabled = false, loading = false, fullWidth = false, style, ...rest }: ButtonProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  const bg = variant === "primary" ? t.colors.primary : variant === "danger" ? t.colors.danger : variant === "secondary" ? t.colors.surface : "transparent"
  const fg = text.color ?? (variant === "primary" || variant === "danger" ? t.colors.onPrimary : t.colors.primary)
  return (
    <PressableScale
      {...rest}
      haptic={false}
      accessibilityLabel={label}
      disabled={disabled || loading}
      onPress={onPress}
      style={[{
        backgroundColor: bg,
        borderRadius: cornerOf(t, STYLE.radius.button),
        minHeight: STYLE.height.button,
        paddingHorizontal: t.spacing.xl,
        borderWidth: variant === "secondary" ? 1 : 0,
        borderColor: t.colors.border,
        flexDirection: "row",
        gap: t.spacing.sm,
        alignItems: "center",
        justifyContent: "center",
        alignSelf: fullWidth ? "stretch" : "flex-start",
      }, box]}
    >
      {loading ? <ActivityIndicator size="small" color={fg} /> : icon ? <Ionicons name={icon} size={18} color={fg} /> : null}
      <RNText style={[TYPE.body, { color: fg, ...weight("body", "600") }, text]}>{label}</RNText>
    </PressableScale>
  )
}

// The smallest comfortable touch target: 44pt on iOS, 48dp on Android.
const TOUCH = Platform.OS === "android" ? 48 : 44

export function IconButton({ icon, onPress, label, tone = "primary", style, ...rest }: IconButtonProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return (
    <PressableScale {...rest} haptic={false} accessibilityLabel={label} onPress={onPress} style={[{ width: TOUCH, height: TOUCH, alignItems: "center", justifyContent: "center", borderRadius: t.radius.pill }, box]}>
      <Ionicons name={icon} size={22} color={text.color ?? toneColor(tone, t.colors)} />
    </PressableScale>
  )
}

export function ListItem({ title, subtitle, leading, trailing, onPress, style, ...rest }: ListItemProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  const body = (
    <>
      {leading}
      <View style={{ flex: 1, gap: 2 }}>
        <RNText style={[TYPE.body, { color: t.colors.text, ...weight("body", "500") }, text]}>{title}</RNText>
        {subtitle ? <RNText style={[TYPE.callout, { color: t.colors.textMuted }, text]}>{subtitle}</RNText> : null}
      </View>
      {trailing ?? (onPress ? <Ionicons name="chevron-forward" size={20} color={t.colors.textMuted} /> : null)}
    </>
  )
  const line = { flexDirection: "row" as const, alignItems: "center" as const, gap: t.spacing.md, paddingVertical: t.spacing.md, minHeight: 56, borderBottomWidth: 1, borderColor: t.colors.border }
  if (onPress) return <Pressable {...rest} accessibilityRole="button" onPress={onPress} style={({ pressed }) => [line, box, pressed ? { backgroundColor: t.colors.surfaceAlt } : null]}>{body}</Pressable>
  return <View {...rest} style={[line, box]}>{body}</View>
}

export function Stat({ label, value, caption, size = "sm", tone, style, ...rest }: StatProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return (
    <View {...rest} style={[{ gap: 2 }, box]}>
      <RNText style={[TYPE.label, { color: t.colors.textMuted }, text]}>{label}</RNText>
      <RNText style={[size === "lg" ? TYPE.largeTitle : TYPE.heading, { color: toneColor(tone, t.colors), fontVariant: ["tabular-nums"] }, text]}>{String(value)}</RNText>
      {caption ? <RNText style={[TYPE.caption, { color: t.colors.textMuted }, text]}>{caption}</RNText> : null}
    </View>
  )
}

// The fill slides in with translateX over the measured track width rather
// than animating its width, so it never re-runs layout per frame.
export function ProgressBar({ value, tone = "primary", style, ...rest }: ProgressBarProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  const m = useMotion()
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0))
  const [width, setWidth] = React.useState(0)
  const p = useSharedValue(m.reduced ? pct : 0)
  React.useEffect(() => {
    p.set(m.reduced ? pct : withSpring(pct, m.spring))
  }, [p, pct, m.reduced, m.spring])
  const fill = useAnimatedStyle(() => ({ transform: [{ translateX: (Math.min(1, p.get()) - 1) * width }] }), [p, width])
  return (
    <View {...rest} accessibilityRole="progressbar" onLayout={(e) => setWidth(e.nativeEvent.layout.width)} style={[{ height: 8, borderRadius: t.radius.pill, backgroundColor: t.colors.border, overflow: "hidden" }, box]}>
      <Animated.View style={[{ height: 8, borderRadius: t.radius.pill, backgroundColor: text.color ?? toneColor(tone, t.colors), opacity: width ? 1 : 0 }, fill]} />
    </View>
  )
}

export function SearchField({ value, onChangeText, placeholder = "Search", onSubmit, style, ...rest }: SearchFieldProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return (
    <View {...rest} style={[{ flexDirection: "row", alignItems: "center", gap: t.spacing.sm, minHeight: STYLE.height.search, paddingHorizontal: t.spacing.md, borderRadius: cornerOf(t, STYLE.radius.search), backgroundColor: t.colors.surfaceAlt }, box]}>
      <Ionicons name="search" size={20} color={t.colors.textMuted} />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        onChangeText={onChangeText}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={t.colors.textMuted}
        returnKeyType="search"
        autoCorrect={false}
        autoCapitalize="none"
        style={[TYPE.body, { flex: 1, color: t.colors.text, paddingVertical: t.spacing.sm }, text]}
      />
      {value ? (
        <PressableScale haptic={false} accessibilityLabel="Clear search" onPress={() => onChangeText("")} style={{ padding: 6, margin: -6 }}>
          <Ionicons name="close-circle" size={20} color={t.colors.textMuted} />
        </PressableScale>
      ) : null}
    </View>
  )
}

export function TextField({ label, value, onChangeText, placeholder, keyboard = "default", multiline = false, style, ...rest }: TextFieldProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  // The field is what shows a fill, a border or a corner; the room around it belongs to the label and field together.
  const outer: ViewStyle = {}
  const field: ViewStyle = {}
  for (const [k, v] of Object.entries(box)) Object.assign(/^(margin|flex|alignSelf|opacity|gap|width)/.test(k) ? outer : field, { [k]: v })
  return (
    <View {...rest} style={[{ gap: t.spacing.xs }, outer]}>
      <RNText style={[TYPE.label, { color: t.colors.text }, text]}>{label}</RNText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        multiline={multiline}
        keyboardType={keyboard === "number" ? "numeric" : keyboard === "email" ? "email-address" : "default"}
        placeholderTextColor={t.colors.textMuted}
        style={[TYPE.body, { borderWidth: 1, borderColor: t.colors.border, borderRadius: cornerOf(t, STYLE.radius.field), paddingHorizontal: t.spacing.lg, paddingVertical: t.spacing.md, color: t.colors.text, backgroundColor: t.colors.surface, minHeight: multiline ? 112 : STYLE.height.field, textAlignVertical: multiline ? "top" : "center" }, field, text]}
      />
    </View>
  )
}

export function Toggle({ label, value, onValueChange, description, style, ...rest }: ToggleProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  // iOS draws a white thumb on any track. Android tints the track faintly and the thumb in both states, so a white thumb on a pale track is nearly invisible: the thumb carries the colour there, as Material switches do.
  const thumb = Platform.OS === "android" ? (value ? t.colors.primary : t.dark ? "#bdbdbd" : "#ececec") : "#fff"
  return (
    <View {...rest} style={[{ flexDirection: "row", alignItems: "center", gap: t.spacing.md }, box]}>
      <View style={{ flex: 1 }}>
        <RNText style={[TYPE.body, { color: t.colors.text }, text]}>{label}</RNText>
        {description ? <RNText style={[TYPE.caption, { color: t.colors.textMuted }, text]}>{description}</RNText> : null}
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onValueChange} trackColor={{ false: t.colors.border, true: t.colors.primary }} thumbColor={thumb} />
    </View>
  )
}

export function TimeField({ label, value, onChange, style, ...rest }: TimeFieldProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  const [hour = 0, minute = 0] = value.split(":").map((part) => Number(part) || 0)
  const pad = (n: number) => String(n).padStart(2, "0")
  const set = (h: number, m: number) => onChange(pad((h + 24) % 24) + ":" + pad((m + 60) % 60))
  const part = (name: string, shown: number, step: (by: number) => void) => (
    <View style={{ flexDirection: "row", alignItems: "center" }}>
      <IconButton icon="remove" label={"Earlier " + name} onPress={() => step(-1)} />
      <RNText style={[TYPE.heading, { color: t.colors.text, fontVariant: ["tabular-nums"], minWidth: 32, textAlign: "center" }]}>{pad(shown)}</RNText>
      <IconButton icon="add" label={"Later " + name} onPress={() => step(1)} />
    </View>
  )
  return (
    <View {...rest} style={[{ gap: t.spacing.xs }, box]}>
      <RNText style={[TYPE.label, { color: t.colors.text }, text]}>{label}</RNText>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: t.colors.border, borderRadius: cornerOf(t, STYLE.radius.field), backgroundColor: t.colors.surface }}>
        {part("hour", hour, (by) => set(hour + by, minute))}
        <RNText style={[TYPE.heading, { color: t.colors.textMuted }]}>:</RNText>
        {part("minute", minute, (by) => set(hour, minute + by * 5))}
      </View>
    </View>
  )
}

export function EmptyState({ title, message, icon = "star-outline", art, action, style, ...rest }: EmptyStateProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return (
    <View {...rest} style={[{ alignItems: "center", gap: t.spacing.sm, paddingVertical: t.spacing.xxl }, box]}>
      {art ?? (
        <View style={{ width: 72, height: 72, borderRadius: 36, backgroundColor: t.colors.primarySoft, alignItems: "center", justifyContent: "center", marginBottom: t.spacing.sm }}>
          <Ionicons name={icon} size={32} color={t.colors.primary} />
        </View>
      )}
      <RNText style={[TYPE.heading, { color: t.colors.text }, text]}>{title}</RNText>
      {message ? <RNText style={[TYPE.callout, { color: t.colors.textMuted, textAlign: "center" }, text]}>{message}</RNText> : null}
      {action ? <Button label={action.label} onPress={action.onPress} /> : null}
    </View>
  )
}

export function Badge({ label, tone = "primary", style, ...rest }: BadgeProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  const c = toneColor(tone, t.colors)
  return (
    <View {...rest} style={[{ borderRadius: t.radius.pill, backgroundColor: tone === "primary" ? t.colors.primarySoft : t.colors.surfaceAlt, paddingHorizontal: t.spacing.md, paddingVertical: t.spacing.xxs + 2, alignSelf: "flex-start" }, box]}>
      <RNText style={[TYPE.label, { color: c }, text]}>{label}</RNText>
    </View>
  )
}

export function Icon({ name, size = 20, tone, style, ...rest }: IconProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return <Ionicons {...rest} name={name} size={size} color={text.color ?? toneColor(tone, t.colors)} style={box} />
}

export function Section({ title, children, action, style, ...rest }: SectionProps & Styled) {
  const t = useTheme()
  const { box, text } = own(style)
  return (
    <View {...rest} style={[{ gap: t.spacing.sm, marginTop: t.spacing.sm }, box]}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <RNText style={[TYPE.heading, { color: t.colors.text }, text]}>{title}</RNText>
        {/* Plain text, not a padded Button, so the label ends exactly on the screen margin; the padding is on its left only, to keep the touch target. */}
        {action ? (
          <PressableScale haptic={false} onPress={action.onPress} accessibilityLabel={action.label} style={{ minHeight: 44, justifyContent: "center", paddingLeft: t.spacing.md }}>
            <RNText style={[TYPE.label, { color: t.colors.primary }]}>{action.label}</RNText>
          </PressableScale>
        ) : null}
      </View>
      <View style={{ gap: t.spacing.md }}>{children}</View>
    </View>
  )
}

export function Divider({ style, ...rest }: DividerProps | Styled) {
  const t = useTheme()
  const { box } = own(style)
  return <View {...rest} style={[{ height: 1, backgroundColor: t.colors.border }, box]} />
}
`
