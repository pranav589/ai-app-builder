import * as React from "react"
import { cn } from "cn"

/** Where the selection is in the canvas, and the top and bottom of the phone screen it's on. */
export type ElementPlace = { centerX: number; top: number; bottom: number; screenTop: number; screenBottom: number }

const HEIGHT = 46
const EDGE = 8
const GAP = 14
/** Clears the size label, which is under the selection, or above one that reaches the bottom of the screen. */
const LABEL = 26
/** Clears the theme menu at the top of the canvas. */
const TOP_BAR = 60
/** Clears the undo bar at the bottom. */
const BOTTOM_BAR = 62

/** One row of tools above the selection, or under it when there's no room. */
export function FloatingToolbar({ label, place, hidden, children }: { label: string; place: ElementPlace; hidden: boolean; children: React.ReactNode }) {
  const ref = React.useRef<HTMLDivElement>(null)
  const [width, setWidth] = React.useState(0)
  React.useLayoutEffect(() => setWidth(ref.current?.offsetWidth ?? 0), [])

  const minTop = Math.max(TOP_BAR, place.screenTop)
  const above = place.top - GAP - HEIGHT - (place.bottom + LABEL > place.screenBottom ? LABEL : 0)
  const offScreen = place.bottom < place.screenTop || place.top > place.screenBottom
  return (
    <div
      ref={ref}
      data-canvas-ui
      role="toolbar"
      aria-label={label}
      // Keeps the keyboard with the screen, so its shortcuts still work after a click here.
      onMouseDown={(e) => !(e.target as HTMLElement).closest("input, textarea, label") && e.preventDefault()}
      className={cn(
        "absolute z-20 flex w-max items-center gap-0.5 rounded-(--r-md) border border-border bg-background p-1 shadow-lg transition-opacity duration-150",
        (hidden || offScreen) && "pointer-events-none opacity-0"
      )}
      style={{
        height: HEIGHT,
        left: `clamp(${EDGE}px, ${place.centerX - width / 2}px, calc(100% - ${width + EDGE}px))`,
        top: above >= minTop ? `min(${above}px, calc(100% - ${HEIGHT + BOTTOM_BAR}px))` : `max(${minTop}px, min(${place.bottom + GAP + LABEL}px, calc(100% - ${HEIGHT + BOTTOM_BAR}px)))`,
      }}
    >
      {children}
    </div>
  )
}
