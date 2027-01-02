// Dragging from an empty spot of the screen selects everything the area touches.

import { drawMarquee, hide } from "./overlay"
import { outermost } from "./pick"
import type { Gesture } from "./pointer"
import { boxOf } from "./tree"

export function marquee(fromX: number, fromY: number, kept: HTMLElement[], select: (els: HTMLElement[]) => void): Gesture {
  const all = outermost().map((el) => ({ el, box: boxOf([el]) }))
  let shown = kept.length
  let found = kept
  return {
    move(x, y) {
      const area = { left: Math.min(x, fromX), right: Math.max(x, fromX), top: Math.min(y, fromY), bottom: Math.max(y, fromY) }
      drawMarquee(area)
      const inside = all.filter(({ box }) => box.left < area.right && box.right > area.left && box.top < area.bottom && box.bottom > area.top).map(({ el }) => el)
      found = [...new Set([...kept, ...inside])]
      // Shown as it grows.
      if (found.length !== shown) select(found)
      shown = found.length
    },
    end() {
      hide("marquee")
      select(found)
    },
    cancel() {
      hide("marquee")
      select(kept)
    },
  }
}
