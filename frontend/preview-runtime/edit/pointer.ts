// Follows one press of the pointer. A drag can leave the phone: from then on
// the frame gets no events at all, so the host passes them on (pointerFromHost).

import { post } from "../bridge"

export type Keys = { shift: boolean; alt: boolean }
export type Gesture = {
  move: (x: number, y: number, keys: Keys) => void
  end: () => void
  /** Puts everything back. */
  cancel: () => void
}

const START_DISTANCE = 4

let active: Gesture | null = null
let moveTo: ((x: number, y: number, keys: Keys) => void) | null = null
let release: ((cancel: boolean) => void) | null = null
let draggedClick = false

export const isDragging = () => !!active
/** Whether the click being handled is the end of a drag, not a tap. */
export const clickEndsDrag = () => draggedClick
export const cancelDrag = () => release?.(true)
export const pointerFromHost = (x: number, y: number, keys: Keys, up: boolean) => (up ? release?.(false) : moveTo?.(x, y, keys))

/** Calls `begin` once the press has become a drag; a press that stays put is a tap and does nothing here. */
export function trackPress(e: PointerEvent, begin: () => Gesture | null) {
  draggedClick = false
  if (e.button !== 0) return
  release?.(true)

  // At most one step per frame, with the latest position.
  let next: [number, number, Keys] | null = null
  let frame = 0
  const step = () => {
    frame = 0
    if (next) active?.move(...next)
  }
  moveTo = (x, y, keys) => {
    if (!active) {
      if (Math.hypot(x - e.clientX, y - e.clientY) < START_DISTANCE) return
      draggedClick = true
      active = begin()
      if (!active) return release?.(true)
      post({ kind: "drag-start" })
    }
    next = [x, y, keys]
    frame ||= requestAnimationFrame(step)
  }
  const onMove = (m: PointerEvent) => {
    if (m.pointerId !== e.pointerId) return
    // Released where nobody told us.
    if (m.pointerType === "mouse" && !m.buttons) release?.(false)
    else moveTo?.(m.clientX, m.clientY, { shift: m.shiftKey, alt: m.altKey })
  }
  const onUp = (u: PointerEvent) => u.pointerId === e.pointerId && release?.(u.type === "pointercancel")
  release = (cancel) => {
    window.removeEventListener("pointermove", onMove, true)
    window.removeEventListener("pointerup", onUp, true)
    window.removeEventListener("pointercancel", onUp, true)
    release = null
    moveTo = null
    cancelAnimationFrame(frame)
    const gesture = active
    if (!gesture) return
    if (!cancel && next) gesture.move(...next)
    active = null
    if (cancel) gesture.cancel()
    else gesture.end()
    post({ kind: "drag-end" })
  }
  window.addEventListener("pointermove", onMove, true)
  window.addEventListener("pointerup", onUp, true)
  window.addEventListener("pointercancel", onUp, true)
}
