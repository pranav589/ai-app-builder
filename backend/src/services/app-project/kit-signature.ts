// Focal patterns for the component kit ("kit/signature.tsx"): different ways to lead a screen, so two apps of the
// same kind don't open on the same layout. The planner picks one per app as its signature; StatHero (kit/media.tsx)
// is one of them. Also the app's wordmark. Re-exported from "@/kit", so screens import them from there.

export const SIGNATURE_PATH = "kit/signature.tsx"

export const SIGNATURE_SOURCE = `// Platform module: focal patterns and the wordmark. Import from "@/kit", never rewrite.
import * as React from "react"
import { Pressable, Text as RNText, View } from "react-native"
import { Ionicons } from "@expo/vector-icons"
import { useTheme } from "@/theme"
import { STYLE } from "./style"
import { TYPE, cornerOf, own, useTokens, weight, type Styled } from "./tokens"

type IconName = React.ComponentProps<typeof Ionicons>["name"]

// #region props
/** The app's name as a brand mark: a small tile in the primary color with an icon (or the name's first letter) and the name in the app's heading face. The top of a sign-in, welcome or onboarding screen, or a home header's leading item. size "lg" for a welcome screen. */
export type WordmarkProps = { name: string; icon?: IconName; size?: "md" | "lg" }
/** Progress toward a goal as a ring of ticks around a big centre value: today's habits done, water drunk, budget used. value is a fraction from 0 to 1; label is the centre text ("3/5", "68%"), caption a muted line under it. */
export type ProgressRingProps = { value: number; label: string; caption?: string; size?: number }
/** A number that moves over time with its direction: a balance, weight, revenue, volume. delta is the signed change in percent (+12.5, -3); series draws small bars, oldest first, the last one highlighted; seriesLabel names the bars ("Last 7 days"). goodWhenDown for numbers where down is good (spending, weight to lose). A quiet surface card, not a gradient. */
export type TrendHeroProps = { value: string | number; label: string; delta?: number; caption?: string; series?: number[]; seriesLabel?: string; goodWhenDown?: boolean }
/** The days of a week as a row of pills to pick a day above a day's list (habits, workouts, meals, bookings). label is the weekday letter or short name, date the day of the month; done marks a day with something completed; the selected day is filled. */
export type WeekStripProps = { days: { label: string; date: number | string; done?: boolean }[]; selected: number; onSelect?: (index: number) => void }
/** A total split into parts as one rounded bar with a legend under it: spending by category, macros, time by project. Each part's color comes from the theme unless given. total is the headline above the bar ("$1,284 this month"). */
export type SegmentBarProps = { segments: { label: string; value: number; color?: string; display?: string }[]; total?: string; label?: string }
/** A summary of 3 or 4 related numbers as a bento grid: the first item is the big tinted tile on the left, the rest stack on the right. Use it instead of a row of equal stat cards. */
export type BentoProps = { items: { label: string; value: string | number; caption?: string; icon?: IconName }[] }
// #endregion props

export function Wordmark({ name, icon, size = "md", style, ...rest }: WordmarkProps & Styled) {
  const { box: mine, text } = own(style)
  const t = useTheme()
  const tile = size === "lg" ? 44 : 32
  return (
    <View {...rest} style={[{ flexDirection: "row", alignItems: "center", gap: t.spacing.sm }, mine]}>
      <View style={{ width: tile, height: tile, borderRadius: Math.round(tile * 0.3), backgroundColor: t.colors.primary, alignItems: "center", justifyContent: "center" }}>
        {icon ? <Ionicons name={icon} size={Math.round(tile * 0.55)} color={t.colors.onPrimary} /> : <RNText style={[TYPE.heading, { color: t.colors.onPrimary, fontSize: Math.round(tile * 0.5), lineHeight: tile }]}>{name.trim().charAt(0).toUpperCase()}</RNText>}
      </View>
      <RNText numberOfLines={1} style={[size === "lg" ? TYPE.title : TYPE.heading, { color: t.colors.text, letterSpacing: -0.4, flexShrink: 1 }, text]}>{name}</RNText>
    </View>
  )
}

const TICKS = 48

export function ProgressRing({ value, label, caption, size = 200, style, ...rest }: ProgressRingProps & Styled) {
  const { box: mine, text } = own(style)
  const t = useTheme()
  const done = Math.round(Math.max(0, Math.min(1, value)) * TICKS)
  const tickW = Math.max(3, Math.round(size / 55))
  const tickH = Math.round(size / 11)
  const r = size / 2 - tickH / 2
  return (
    <View {...rest} accessibilityRole="progressbar" accessibilityLabel={caption ? label + ", " + caption : label} style={[{ width: size, height: size, alignSelf: "center", alignItems: "center", justifyContent: "center" }, mine]}>
      {Array.from({ length: TICKS }, (_, i) => {
        const a = (i / TICKS) * 2 * Math.PI - Math.PI / 2
        return (
          <View
            key={i}
            style={{
              position: "absolute",
              width: tickW,
              height: tickH,
              borderRadius: tickW / 2,
              left: size / 2 + r * Math.cos(a) - tickW / 2,
              top: size / 2 + r * Math.sin(a) - tickH / 2,
              backgroundColor: i < done ? t.colors.primary : t.colors.border,
              transform: [{ rotate: a + Math.PI / 2 + "rad" }],
            }}
          />
        )
      })}
      <RNText numberOfLines={1} adjustsFontSizeToFit style={[TYPE.largeTitle, { color: t.colors.text, fontSize: Math.round(size / 5), lineHeight: Math.round(size / 4.2), maxWidth: size - 2 * tickH - 16, fontVariant: ["tabular-nums"] }, text]}>{label}</RNText>
      {caption ? <RNText numberOfLines={1} style={[TYPE.callout, { color: t.colors.textMuted }, text]}>{caption}</RNText> : null}
    </View>
  )
}

export function TrendHero({ value, label, delta, caption, series, seriesLabel, goodWhenDown = false, style, ...rest }: TrendHeroProps & Styled) {
  const { box: mine, text } = own(style)
  const t = useTheme()
  const k = useTokens()
  const up = (delta ?? 0) >= 0
  const good = goodWhenDown ? !up : up
  const tone = good ? t.colors.success : t.colors.danger
  const bars = (series ?? []).slice(-12)
  const max = Math.max(1, ...bars)
  return (
    <View {...rest} style={[{ backgroundColor: t.colors.surface, borderRadius: t.radius.xl, padding: t.spacing.xl, gap: t.spacing.md, boxShadow: t.dark ? undefined : k.shadow.md, borderWidth: t.dark ? 1 : 0, borderColor: t.colors.border }, mine]}>
      <RNText style={[TYPE.label, { color: t.colors.textMuted }, text]}>{label}</RNText>
      <View style={{ flexDirection: "row", alignItems: "flex-end", flexWrap: "wrap", columnGap: t.spacing.md, rowGap: t.spacing.xs }}>
        <RNText numberOfLines={1} adjustsFontSizeToFit style={[TYPE.largeTitle, { color: t.colors.text, fontSize: 44, lineHeight: 50, letterSpacing: -1.2, fontVariant: ["tabular-nums"], flexShrink: 1 }, text]}>{String(value)}</RNText>
        {delta !== undefined ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, marginBottom: 8, paddingHorizontal: t.spacing.sm, paddingVertical: 2, borderRadius: t.radius.pill, backgroundColor: t.dark ? "rgba(255,255,255,0.06)" : t.colors.surfaceAlt }}>
            <Ionicons name={up ? "arrow-up" : "arrow-down"} size={13} color={tone} />
            <RNText style={[TYPE.label, { color: tone, fontVariant: ["tabular-nums"] }]}>{Math.abs(delta).toFixed(Math.abs(delta) < 10 ? 1 : 0)}%</RNText>
          </View>
        ) : null}
      </View>
      {caption ? <RNText style={[TYPE.callout, { color: t.colors.textMuted }, text]}>{caption}</RNText> : null}
      {bars.length ? (
        <View style={{ gap: t.spacing.xs, marginTop: t.spacing.xs }}>
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 6, height: 56 }}>
            {bars.map((v, i) => (
              <View key={i} style={{ flex: 1, height: Math.max(4, Math.round((v / max) * 56)), borderRadius: 4, backgroundColor: i === bars.length - 1 ? t.colors.primary : t.colors.primarySoft }} />
            ))}
          </View>
          {seriesLabel ? <RNText style={[TYPE.caption, { color: t.colors.textMuted }, text]}>{seriesLabel}</RNText> : null}
        </View>
      ) : null}
    </View>
  )
}

export function WeekStrip({ days, selected, onSelect, style, ...rest }: WeekStripProps & Styled) {
  const { box: mine } = own(style)
  const t = useTheme()
  return (
    <View {...rest} accessibilityRole="tablist" style={[{ flexDirection: "row", gap: t.spacing.xs }, mine]}>
      {days.map((d, i) => {
        const on = i === selected
        return (
          <Pressable
            key={i}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            accessibilityLabel={d.label + " " + d.date}
            onPress={onSelect ? () => onSelect(i) : undefined}
            style={({ pressed }) => ({ flex: 1, minHeight: 64, paddingVertical: t.spacing.sm, alignItems: "center", justifyContent: "center", gap: 2, borderRadius: t.radius.lg, backgroundColor: on ? t.colors.primary : "transparent", opacity: pressed ? 0.8 : 1 })}
          >
            <RNText style={[TYPE.caption, { color: on ? t.colors.onPrimary : t.colors.textMuted }]}>{d.label}</RNText>
            <RNText style={[TYPE.heading, { color: on ? t.colors.onPrimary : t.colors.text, fontVariant: ["tabular-nums"] }]}>{String(d.date)}</RNText>
            <View style={{ width: 5, height: 5, borderRadius: 3, backgroundColor: d.done ? (on ? t.colors.onPrimary : t.colors.primary) : "transparent" }} />
          </Pressable>
        )
      })}
    </View>
  )
}

export function SegmentBar({ segments, total, label, style, ...rest }: SegmentBarProps & Styled) {
  const { box: mine, text } = own(style)
  const t = useTheme()
  const palette = [t.colors.primary, t.colors.accent, t.colors.success, t.colors.textMuted, t.colors.warning]
  const parts = segments.filter((s) => s.value > 0)
  const sum = parts.reduce((n, s) => n + s.value, 0) || 1
  const colorOf = (s: SegmentBarProps["segments"][number], i: number) => s.color ?? palette[i % palette.length]
  return (
    <View {...rest} style={[{ gap: t.spacing.md }, mine]}>
      {label || total ? (
        <View style={{ gap: 2 }}>
          {label ? <RNText style={[TYPE.label, { color: t.colors.textMuted }, text]}>{label}</RNText> : null}
          {total ? <RNText style={[TYPE.title, { color: t.colors.text, fontVariant: ["tabular-nums"] }, text]}>{total}</RNText> : null}
        </View>
      ) : null}
      <View style={{ flexDirection: "row", gap: 3, height: 14 }}>
        {parts.map((s, i) => (
          <View key={s.label} style={{ flex: s.value / sum, borderRadius: 7, backgroundColor: colorOf(s, i) }} />
        ))}
      </View>
      <View style={{ gap: t.spacing.sm }}>
        {parts.map((s, i) => (
          <View key={s.label} style={{ flexDirection: "row", alignItems: "center", gap: t.spacing.sm }}>
            <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: colorOf(s, i) }} />
            <RNText numberOfLines={1} style={[TYPE.callout, { color: t.colors.text, flex: 1 }]}>{s.label}</RNText>
            <RNText style={[TYPE.callout, { color: t.colors.textMuted, fontVariant: ["tabular-nums"] }]}>{s.display ?? Math.round((s.value / sum) * 100) + "%"}</RNText>
          </View>
        ))}
      </View>
    </View>
  )
}

function BentoTile({ item, big }: { item: BentoProps["items"][number]; big: boolean }) {
  const t = useTheme()
  const k = useTokens()
  const fg = big ? t.colors.primary : t.colors.textMuted
  return (
    <View style={{ flex: 1, justifyContent: "space-between", gap: t.spacing.md, padding: t.spacing.lg, borderRadius: cornerOf(t, STYLE.radius.card), backgroundColor: big ? t.colors.primarySoft : t.colors.surface, boxShadow: big || t.dark ? undefined : k.shadow.sm, borderWidth: t.dark && !big ? 1 : 0, borderColor: t.colors.border }}>
      {item.icon ? <Ionicons name={item.icon} size={big ? 24 : 18} color={fg} /> : null}
      <View style={{ gap: 2 }}>
        <RNText numberOfLines={1} adjustsFontSizeToFit style={[big ? TYPE.largeTitle : TYPE.title, { color: t.colors.text, fontVariant: ["tabular-nums"] }]}>{String(item.value)}</RNText>
        <RNText numberOfLines={1} style={[TYPE.label, { color: big ? t.colors.text : t.colors.textMuted }]}>{item.label}</RNText>
        {item.caption ? <RNText numberOfLines={2} style={[TYPE.caption, { color: t.colors.textMuted }]}>{item.caption}</RNText> : null}
      </View>
    </View>
  )
}

export function Bento({ items, style, ...rest }: BentoProps & Styled) {
  const { box: mine } = own(style)
  const t = useTheme()
  const [first, ...others] = items.slice(0, 4)
  if (!first) return null
  return (
    <View {...rest} style={[{ flexDirection: "row", gap: t.spacing.md, minHeight: others.length > 2 ? 260 : 200 }, mine]}>
      <BentoTile item={first} big />
      {others.length ? <View style={{ flex: 1, gap: t.spacing.md }}>{others.map((it) => <BentoTile key={it.label} item={it} big={false} />)}</View> : null}
    </View>
  )
}
`
