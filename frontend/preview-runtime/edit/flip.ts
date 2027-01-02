// Smooth layout changes: measure, change, then animate everything from where
// it was. A change in the middle of an animation carries on from there.

import type { Tree } from "./tree"

export const EASE = "cubic-bezier(.2,.9,.25,1)"
export const duration = (ms: number) => (window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : ms)

let running: Animation[] = []

export function settle() {
  for (const a of running) a.cancel()
  running = []
}

export function flip(tree: Tree, change: () => void) {
  const nodes = new Set<HTMLElement>()
  for (const c of tree.containers) for (const s of c.slots) for (const n of s.nodes) nodes.add(n)
  const before = new Map([...nodes].filter((n) => n.getClientRects().length).map((n) => [n, n.getBoundingClientRect()]))
  settle()
  change()
  const shift = new Map<Element, { x: number; y: number }>()
  for (const [n, was] of before) {
    const now = n.getBoundingClientRect()
    if (now.width || now.height) shift.set(n, { x: was.left - now.left, y: was.top - now.top })
  }
  const ms = duration(260)
  for (const [n, d] of shift) {
    // A node inside another that moves already moves with it.
    let up = n.parentElement
    while (up && !shift.has(up)) up = up.parentElement
    const carried = (up && shift.get(up)) ?? { x: 0, y: 0 }
    const x = d.x - carried.x
    const y = d.y - carried.y
    if (Math.abs(x) < 0.5 && Math.abs(y) < 0.5) continue
    running.push(n.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "translate(0, 0)" }], { duration: ms, easing: EASE, composite: "add" }))
  }
}
