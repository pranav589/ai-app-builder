// Alignment while an element is placed freely: its edges and middle stick to
// those of its neighbors and of what it's in, with a line showing which.

import { view, type Guide } from "./overlay"
import type { Box } from "./tree"

const REACH = 5

type Line = { at: number; box: Box }
const lines = (boxes: Box[], a: "left" | "top", b: "right" | "bottom"): Line[] => boxes.flatMap((box) => [box[a], (box[a] + box[b]) / 2, box[b]].map((at) => ({ at, box })))

/** How far to shift `box` so it lines up with the nearest of `others` on each axis, and the lines to draw. */
export function snap(box: Box, others: Box[]): { dx: number; dy: number; guides: Guide[] } {
  const guides: Guide[] = []
  const fit = (axis: "x" | "y") => {
    const [a, b, c, d] = axis === "x" ? (["left", "right", "top", "bottom"] as const) : (["top", "bottom", "left", "right"] as const)
    let best: { by: number; line: Line } | null = null
    for (const line of lines(others, a as "left", b as "right")) {
      for (const mine of [box[a], (box[a] + box[b]) / 2, box[b]]) {
        const by = line.at - mine
        if (Math.abs(by) <= view(REACH) && (!best || Math.abs(by) < Math.abs(best.by))) best = { by, line }
      }
    }
    if (!best) return 0
    guides.push({ axis, at: best.line.at, from: Math.min(box[c], best.line.box[c]), to: Math.max(box[d], best.line.box[d]) })
    return best.by
  }
  return { dx: fit("x"), dy: fit("y"), guides }
}

/** The distances between two boxes, or from one to the edges of the one it's in. */
export function distances(a: Box, b: Box): Guide[] {
  const out: Guide[] = []
  const midX = (a.left + a.right) / 2
  const midY = (a.top + a.bottom) / 2
  const add = (axis: "x" | "y", at: number, from: number, to: number) => {
    if (to - from >= 1) out.push({ axis, at, from, to, text: String(Math.round(to - from)) })
  }
  const contains = b.left <= a.left && b.right >= a.right && b.top <= a.top && b.bottom >= a.bottom
  if (contains) {
    add("y", midY, b.left, a.left)
    add("y", midY, a.right, b.right)
    add("x", midX, b.top, a.top)
    add("x", midX, a.bottom, b.bottom)
    return out
  }
  add("y", midY, a.right, b.left)
  add("y", midY, b.right, a.left)
  add("x", midX, a.bottom, b.top)
  add("x", midX, b.bottom, a.top)
  return out
}
