// What follows the pointer while something is dragged: a copy, which nothing
// can clip, while the element itself waits where it was, invisible.

import { EASE, duration } from "./flip"
import { boxOf, type Box } from "./tree"

const LIFTED = "data-pv-lifted"
const SCROLL_EDGE = 56
const SCROLL_SPEED = 9

export type Ghost = {
  /** Moves it this far from where it started. */
  to: (dx: number, dy: number) => void
  /** Ends the drag: it flies to where the element now is, which takes over. */
  land: (to: Box) => void
}

/** Copies `nodes` and hides them. `raised` ones look picked up; the others stay true to size, for placing them exactly. */
export function lift(nodes: HTMLElement[], raised: boolean): Ghost {
  const from = boxOf(nodes)
  const ghost = document.createElement("div")
  ghost.style.cssText = `position:fixed;left:0;top:0;width:${from.right - from.left}px;height:${from.bottom - from.top}px;pointer-events:none;z-index:2147483645;will-change:transform`
  const inner = document.createElement("div")
  inner.style.cssText = "position:absolute;inset:0;transform-origin:center"
  for (const n of nodes) {
    const r = n.getBoundingClientRect()
    if (!r.width && !r.height) continue
    const copy = n.cloneNode(true) as HTMLElement
    for (const c of [copy, ...copy.querySelectorAll("[data-eid]")]) c.removeAttribute("data-eid")
    copy.style.cssText += `;position:absolute;margin:0;left:${r.left - from.left}px;top:${r.top - from.top}px;right:auto;bottom:auto;width:${r.width}px;height:${r.height}px;flex:none`
    inner.append(copy)
  }
  ghost.append(inner)
  document.body.append(ghost)
  for (const n of nodes) n.toggleAttribute(LIFTED, true)
  if (raised) inner.animate([{ transform: "scale(1)", filter: "drop-shadow(0 0 0 rgba(0,0,0,0))" }, { transform: "scale(1.03)", filter: "drop-shadow(0 12px 20px rgba(0,0,0,.22))" }], { duration: duration(160), easing: EASE, fill: "forwards" })

  const at = (left: number, top: number) => `translate3d(${left}px, ${top}px, 0)`
  ghost.style.transform = at(from.left, from.top)
  return {
    to: (dx, dy) => (ghost.style.transform = at(from.left + dx, from.top + dy)),
    land(to) {
      const flight = ghost.animate([{ transform: ghost.style.transform }, { transform: at(to.left, to.top) }], { duration: raised ? duration(200) : 0, easing: EASE, fill: "forwards" })
      if (raised) inner.animate([{ transform: "scale(1)", filter: "none" }], { duration: duration(200), easing: EASE, fill: "forwards" })
      const show = () => {
        ghost.remove()
        for (const n of nodes) n.removeAttribute(LIFTED)
      }
      if (raised) void flight.finished.then(show, show)
      else show()
    },
  }
}

function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    if (n.scrollHeight > n.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(n).overflowY)) return n
  }
  return null
}

/** Scrolls what `el` is in while the pointer is near its top or bottom; call it every frame. */
export function edgeScroll(el: HTMLElement): (y: number) => void {
  const scroller = scrollerOf(el)
  return (y) => {
    if (!scroller) return
    const s = boxOf([scroller])
    const by = y < s.top + SCROLL_EDGE ? (y - s.top - SCROLL_EDGE) / SCROLL_EDGE : y > s.bottom - SCROLL_EDGE ? (y - s.bottom + SCROLL_EDGE) / SCROLL_EDGE : 0
    if (by) scroller.scrollTop += Math.max(-1, Math.min(1, by)) * SCROLL_SPEED
  }
}
