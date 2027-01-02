// Where several boxes go when they're lined up with each other or spread out.

import type { Align } from "@app/shared/preview/protocol"
import type { Box } from "./tree"

export const around = (boxes: Box[]): Box => ({
  left: Math.min(...boxes.map((b) => b.left)),
  top: Math.min(...boxes.map((b) => b.top)),
  right: Math.max(...boxes.map((b) => b.right)),
  bottom: Math.max(...boxes.map((b) => b.bottom)),
})

/** A box moved by this much. */
export const shifted = (b: Box, dx: number, dy: number): Box => ({ left: b.left + dx, right: b.right + dx, top: b.top + dy, bottom: b.bottom + dy })

/** Each box's new place, in the same order. They line up inside `room`; spreading keeps the outer two where they are. */
export function aligned(boxes: Box[], how: Align, room: Box = around(boxes)): Box[] {
  switch (how) {
    case "left":
      return boxes.map((b) => shifted(b, room.left - b.left, 0))
    case "center":
      return boxes.map((b) => shifted(b, (room.left + room.right - b.left - b.right) / 2, 0))
    case "right":
      return boxes.map((b) => shifted(b, room.right - b.right, 0))
    case "top":
      return boxes.map((b) => shifted(b, 0, room.top - b.top))
    case "middle":
      return boxes.map((b) => shifted(b, 0, (room.top + room.bottom - b.top - b.bottom) / 2))
    case "bottom":
      return boxes.map((b) => shifted(b, 0, room.bottom - b.bottom))
  }
  const [from, to] = how === "spread-x" ? (["left", "right"] as const) : (["top", "bottom"] as const)
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a][from] + boxes[a][to] - boxes[b][from] - boxes[b][to])
  const taken = boxes.reduce((sum, b) => sum + b[to] - b[from], 0)
  const gap = (room[to] - room[from] - taken) / Math.max(1, boxes.length - 1)
  const out = [...boxes]
  let at = room[from]
  for (const i of order) {
    const by = at - boxes[i][from]
    out[i] = how === "spread-x" ? shifted(boxes[i], by, 0) : shifted(boxes[i], 0, by)
    at += boxes[i][to] - boxes[i][from] + gap
  }
  return out
}
