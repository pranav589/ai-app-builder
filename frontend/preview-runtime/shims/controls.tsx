// The controls react-native-web leaves out or draws one way for every platform: Switch, ActivityIndicator and pull to
// refresh, each drawn the way the phone being previewed draws it (iOS or Android).

import * as React from "react"
import { createPortal } from "react-dom"
import * as RN from "react-native-web"
import { config, onDevice } from "../bridge"

let IOS = true
let MAX = 0
onDevice(() => {
  IOS = config.platform === "ios"
  MAX = IOS ? 140 : 110
})

/** The colour at a strength out of 100. react-native-web only parses hex, rgb(a) and named colours, so no color-mix(). */
function mixed(color: string, percent: number) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)
  if (!hex) return color
  const n = parseInt(hex[1], 16)
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${percent / 100})`
}

// ---------------------------------------------------------------- Switch

type SwitchProps = {
  value?: boolean
  onValueChange?: (value: boolean) => void
  disabled?: boolean
  trackColor?: { false?: string | null; true?: string | null }
  thumbColor?: string | null
  ios_backgroundColor?: string
} & Omit<React.ComponentProps<typeof RN.View>, "children">

/**
 * iOS: a 51x31 pill with a white thumb. Android: the Material 2 switch React Native uses (SwitchCompat), a slim track
 * with a larger thumb that overhangs it. There the track colour is applied through a colour filter over a 30% black
 * drawable, so a track colour shows at about 38% strength, and a thumb colour tints the thumb in both states.
 */
export function Switch({ value = false, onValueChange, disabled = false, trackColor, thumbColor, ios_backgroundColor, style, ...rest }: SwitchProps) {
  const on = value
  const toggle = () => onValueChange?.(!on)
  const frame = { opacity: disabled ? 0.5 : 1 }
  const slide = { transitionProperty: "left, background-color", transitionDuration: "0.2s" } as const
  if (IOS) {
    const track = on ? (trackColor?.true ?? "#34c759") : (ios_backgroundColor ?? trackColor?.false ?? "#e9e9ea")
    return (
      <RN.Pressable {...rest} disabled={disabled} onPress={toggle} accessibilityRole="switch" accessibilityState={{ checked: on, disabled }} style={[{ width: 51, height: 31, borderRadius: 15.5, backgroundColor: track, justifyContent: "center", transitionProperty: "background-color", transitionDuration: "0.25s" }, frame, style]}>
        <RN.View style={[{ position: "absolute", top: 2, left: on ? 22 : 2, width: 27, height: 27, borderRadius: 13.5, backgroundColor: thumbColor ?? "#ffffff", boxShadow: "0 3px 8px rgba(0,0,0,0.15), 0 1px 1px rgba(0,0,0,0.16)" }, slide]} />
      </RN.Pressable>
    )
  }
  const accent = "#2196f3"
  const track = on ? mixed(trackColor?.true ?? accent, 38) : mixed(trackColor?.false ?? "#000000", trackColor?.false ? 38 : 26)
  const thumb = thumbColor ?? (on ? accent : "#ececec")
  return (
    <RN.Pressable {...rest} disabled={disabled} onPress={toggle} accessibilityRole="switch" accessibilityState={{ checked: on, disabled }} style={[{ width: 48, height: 32, justifyContent: "center", alignItems: "center" }, frame, style]}>
      <RN.View style={[{ width: 36, height: 14, borderRadius: 7, backgroundColor: track }, slide]} />
      <RN.View style={[{ position: "absolute", top: 6, left: on ? 22 : 6, width: 20, height: 20, borderRadius: 10, backgroundColor: thumb, boxShadow: "0 1px 3px rgba(0,0,0,0.4)" }, slide]} />
    </RN.Pressable>
  )
}

// ---------------------------------------------------------------- ActivityIndicator

const SPOKES = Array.from({ length: 12 }, (_, i) => i)

function IosSpinner({ size, color, progress }: { size: number; color: string; progress?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" className={progress === undefined ? "pv-ios-spin" : undefined} aria-hidden>
      {SPOKES.map((i) => (
        <line key={i} x1="10" y1="2.2" x2="10" y2="5.6" stroke={color} strokeWidth="1.7" strokeLinecap="round" transform={`rotate(${i * 30} 10 10)`} opacity={progress === undefined ? 0.2 + (0.8 * (i + 1)) / 12 : i / 12 < progress ? 0.2 + (0.8 * (i + 1)) / 12 : 0} />
      ))}
    </svg>
  )
}

function MaterialSpinner({ size, color }: { size: number; color: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" className="pv-md-spin" aria-hidden>
      <circle cx="24" cy="24" r="20" fill="none" stroke={color} strokeWidth="4" strokeLinecap="round" className="pv-md-arc" />
    </svg>
  )
}

type IndicatorProps = { animating?: boolean; color?: string; size?: "small" | "large" | number; hidesWhenStopped?: boolean; style?: React.ComponentProps<typeof RN.View>["style"] }

/** iOS draws twelve fading spokes that step round, Android a Material arc that grows and shrinks while it turns. */
export function ActivityIndicator({ animating = true, color, size = "small", hidesWhenStopped = true, style, ...rest }: IndicatorProps) {
  const px = typeof size === "number" ? size : size === "large" ? 36 : 20
  const hidden = !animating && hidesWhenStopped
  return (
    <RN.View {...rest} accessibilityRole="progressbar" style={[{ width: px, height: px, alignItems: "center", justifyContent: "center", opacity: hidden ? 0 : 1 }, style]}>
      {animating ? IOS ? <IosSpinner size={px} color={color ?? "#999999"} /> : <MaterialSpinner size={px} color={color ?? "#2196f3"} /> : null}
    </RN.View>
  )
}

// ---------------------------------------------------------------- pull to refresh

type RefreshControlProps = { refreshing?: boolean | null; onRefresh?: (() => void) | null; tintColor?: string; colors?: string[]; progressBackgroundColor?: string }

/** Only describes the control: the list that was given it draws it (see withPullToRefresh). */
export function RefreshControl(_props: RefreshControlProps) {
  return null
}

const TRIGGER = 70
const REST = 56

type Rect = { top: number; left: number; width: number }

/**
 * A list's pull to refresh. React Native web has none, so the wrapper listens on the list's own element for a mouse
 * drag or a trackpad scroll past the top: on iOS the content follows the finger and a spinner appears above it, on
 * Android a white disc drops in from the top edge. It only holds while the app says it is refreshing, as on a phone.
 */
function Pullable({ control, children }: { control: RefreshControlProps; children: React.ReactNode }) {
  const host = React.useRef<HTMLDivElement>(null)
  const [pull, setPull] = React.useState(0)
  const [active, setActive] = React.useState(false)
  const [rect, setRect] = React.useState<Rect>({ top: 0, left: 0, width: 0 })
  const latest = React.useRef(control)
  latest.current = control
  const refreshing = !!control.refreshing
  const shown = refreshing ? Math.max(pull, REST) : pull

  React.useEffect(() => {
    const el = host.current
    if (!el) return
    const scroller = () => el.firstElementChild as HTMLElement | null
    const atTop = () => (scroller()?.scrollTop ?? 1) <= 0
    const measure = () => {
      const r = scroller()?.getBoundingClientRect()
      if (r) setRect({ top: r.top, left: r.left, width: r.width })
    }
    let amount = 0
    let startY: number | null = null
    let moved = false
    let idle: number | undefined
    const set = (v: number) => {
      amount = Math.max(0, Math.min(MAX, v))
      setPull(amount)
    }
    const release = () => {
      startY = null
      document.body.style.userSelect = ""
      setActive(false)
      if (amount >= TRIGGER) latest.current.onRefresh?.()
      set(0)
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.pointerType === "touch" || !atTop()) return
      startY = e.clientY
      moved = false
      measure()
    }
    const move = (e: PointerEvent) => {
      if (startY === null) return
      const dy = e.clientY - startY
      if (dy < 8 && !moved) return
      moved = true
      document.body.style.userSelect = "none"
      setActive(true)
      set(dy * 0.5)
    }
    const up = () => {
      if (startY === null) return
      const was = moved
      release()
      // The drag ended on whatever was under the pointer: that must not count as a tap on it.
      if (was) window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true })
    }
    const wheel = (e: WheelEvent) => {
      const pulling = amount > 0
      if (!pulling && !(e.deltaY < 0 && atTop())) return
      if (!pulling) measure()
      setActive(true)
      set(amount - e.deltaY * 0.5)
      window.clearTimeout(idle)
      idle = window.setTimeout(release, 180)
    }
    el.addEventListener("pointerdown", down)
    window.addEventListener("pointermove", move)
    window.addEventListener("pointerup", up)
    el.addEventListener("wheel", wheel, { passive: true })
    return () => {
      el.removeEventListener("pointerdown", down)
      window.removeEventListener("pointermove", move)
      window.removeEventListener("pointerup", up)
      el.removeEventListener("wheel", wheel)
      window.clearTimeout(idle)
    }
  }, [])

  // iOS pushes the list's content down with the finger; Android leaves it where it is.
  React.useEffect(() => {
    const content = (host.current?.firstElementChild as HTMLElement | null)?.firstElementChild as HTMLElement | null
    if (!content || !IOS) return
    content.style.transition = active ? "none" : "transform 0.3s cubic-bezier(0.2, 0.8, 0.2, 1)"
    content.style.transform = shown ? `translateY(${shown}px)` : ""
  }, [shown, active])

  const tint = control.tintColor ?? "#999999"
  const disc = 40
  const overlay = IOS ? (
    <div style={{ position: "fixed", left: rect.left + rect.width / 2 - 10, top: rect.top + shown / 2 - 10, opacity: shown > 4 ? 1 : 0, pointerEvents: "none", zIndex: 5 }}>
      {refreshing ? <IosSpinner size={20} color={tint} /> : <IosSpinner size={20} color={tint} progress={Math.min(1, shown / TRIGGER)} />}
    </div>
  ) : (
    <div style={{ position: "fixed", left: rect.left + rect.width / 2 - disc / 2, top: rect.top + Math.min(shown, 90) - disc, width: disc, height: disc, borderRadius: disc / 2, background: control.progressBackgroundColor ?? "#ffffff", boxShadow: "0 2px 6px rgba(0,0,0,0.3)", display: "flex", alignItems: "center", justifyContent: "center", opacity: shown > 4 ? 1 : 0, pointerEvents: "none", zIndex: 5, transition: active ? "none" : "top 0.3s, opacity 0.2s" }}>
      <MaterialSpinner size={26} color={control.colors?.[0] ?? "#2196f3"} />
    </div>
  )
  return (
    <div ref={host} style={{ display: "contents" }}>
      {children}
      {createPortal(overlay, document.body)}
    </div>
  )
}

type RefreshProps = { refreshControl?: React.ReactElement<RefreshControlProps>; onRefresh?: (() => void) | null; refreshing?: boolean | null; keyboardDismissMode?: string }

/** A scrollable that takes a refreshControl, or FlatList's onRefresh and refreshing, and draws the pull to refresh itself. */
export function withPullToRefresh(Scrollable: React.ElementType): React.ElementType {
  // keyboardDismissMode is dropped: react-native-web's "on-drag" closes the keyboard on any scroll, including the one
  // the browser makes to keep the cursor in view while typing, so a field low on the screen lost it at every key.
  const Refreshable = React.forwardRef<unknown, RefreshProps>(function Refreshable({ refreshControl, onRefresh, refreshing, keyboardDismissMode: _, ...rest }, ref) {
    const control: RefreshControlProps | null = refreshControl ? refreshControl.props : onRefresh ? { onRefresh, refreshing } : null
    const list = <Scrollable {...rest} ref={ref} />
    return control?.onRefresh ? <Pullable control={control}>{list}</Pullable> : list
  })
  Refreshable.displayName = "Refreshable"
  return Refreshable
}
