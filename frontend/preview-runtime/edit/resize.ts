// Resizing by a handle. What that means depends on the element: a text
// changes its font size, a box its width and height, and a kit component the
// prop or width it is sized by.

import { elementKind } from "@app/shared/preview/element-names"
import { hasSizeProp, takesStyle } from "@app/shared/preview/kit-props"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { applyEdit, placedNode, sizeOf } from "./apply"
import { parentOf, tagOf } from "./describe"
import { shifted } from "./align"
import { readLayout } from "./copies"
import { carrierOf, isPlaced, pinsOf, putAt, px, roomOf, round, seenBox, type Style } from "./place"
import { drawGuides, view, type Guide, type Handle } from "./overlay"
import type { Gesture } from "./pointer"
import { dropStep, newStep } from "./steps"
import { boxOf } from "./tree"

const CORNERS: Handle[] = ["nw", "ne", "sw", "se"]
const MIN_FONT = 8
const MAX_FONT = 96
const MIN_SIZE = 8
const SNAP = 6

type Kind = "font" | "size" | "width" | "box"

function kindOf(el: HTMLElement): Kind | null {
  // The screen's outermost element is the screen itself.
  if (!parentOf(el)) return null
  const tag = tagOf(el)
  if (hasSizeProp(tag)) return "size"
  if (elementKind(tag) === "text") return "font"
  // A kit component that takes no style can still be given room.
  return el.dataset.kit === "1" && !takesStyle(tag) ? "width" : "box"
}

const HANDLES: Record<Kind, Handle[]> = {
  font: [...CORNERS, "w", "e"],
  size: CORNERS,
  width: ["w", "e"],
  box: [...CORNERS, "n", "s", "w", "e"],
}

export function handlesOf(el: HTMLElement): Handle[] {
  const kind = kindOf(el)
  return kind ? HANDLES[kind] : []
}

/** In a row, flex decides a width over `width` itself (and a height in a column): a size set by hand turns that off. */
function fixedSize(node: HTMLElement, side: "width" | "height"): Style {
  const cs = getComputedStyle(node)
  const main = node.parentElement && getComputedStyle(node.parentElement).flexDirection.startsWith("row") ? "width" : "height"
  return main === side && (px(cs.flexGrow) > 0 || cs.flexBasis !== "auto") ? { flexGrow: "0", flexShrink: "0", flexBasis: "auto" } : {}
}

type Result = { edit: Omit<ElementEdit, "eid">; label: string; guides?: Guide[] }
type Resizer = (dx: number, dy: number, keepRatio: boolean) => Result

/** How much bigger a corner drag makes something `w` by `h`. */
const growth = (dx: number, dy: number, w: number, h: number) => {
  const x = dx / w
  const y = dy / h
  return Math.max(0.05, 1 + (Math.abs(x) > Math.abs(y) ? x : y))
}

function wordsBox(el: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect()
}

function fontResizer(el: HTMLElement): Resizer {
  const cs = getComputedStyle(el)
  const font = px(cs.fontSize)
  const line = px(cs.lineHeight)
  const words = wordsBox(el)
  return (dx, dy) => {
    const size = Math.round(Math.min(MAX_FONT, Math.max(MIN_FONT, font * growth(dx, dy, words.width || 1, words.height || 1))) * 2) / 2
    return { edit: { style: { fontSize: `${size}px`, ...(line ? { lineHeight: round((line * size) / font) } : {}) } }, label: `${size}` }
  }
}

function sizeResizer(el: HTMLElement): Resizer {
  const from = sizeOf(el)
  return (dx, dy) => {
    const size = Math.round(Math.max(MIN_SIZE, Math.min(window.innerWidth, from * growth(dx, dy, from, from))))
    return { edit: { props: { size } }, label: `${size}` }
  }
}

function boxResizer(el: HTMLElement, handle: Handle): Resizer {
  const node = placedNode(el)
  const box = boxOf([el])
  const width = box.right - box.left
  const height = box.bottom - box.top
  const room = roomOf(node)
  // Up to the edge of the screen, on the side it grows to.
  const c = carrierOf(readLayout(), el)
  const growsLeft = handle.includes("w") && (isPlaced(c) || pinsOf(c).x === "end")
  const widest = Math.max(width, growsLeft ? box.right : window.innerWidth - box.left)
  const row = getComputedStyle(node.parentElement!).flexDirection.startsWith("row")
  const neighbors = [...(node.parentElement?.children ?? [])].filter((c) => c !== node && c.getClientRects().length).map((c) => boxOf([c]))
  const sizesX = /[ew]/.test(handle)
  const sizesY = /[ns]/.test(handle)
  const fixed = { ...(sizesX ? fixedSize(node, "width") : {}), ...(sizesY ? fixedSize(node, "height") : {}) }

  return (dx, dy, keepRatio) => {
    const guides: Guide[] = []
    let w = sizesX ? width + dx : width
    let h = sizesY ? height + dy : height
    if (keepRatio && sizesX && sizesY) {
      const k = growth(dx, dy, width, height)
      w = width * k
      h = height * k
    }
    // Sticks to the size of a neighbor, shown by a line along it.
    for (const n of neighbors) {
      if (sizesX && Math.abs(n.right - n.left - w) < view(SNAP)) {
        w = n.right - n.left
        guides.push({ axis: "y", at: n.bottom, from: n.left, to: n.right })
      }
      if (sizesY && !keepRatio && Math.abs(n.bottom - n.top - h) < view(SNAP)) {
        h = n.bottom - n.top
        guides.push({ axis: "x", at: n.right, from: n.top, to: n.bottom })
      }
    }
    const fill = sizesX && !row && Math.abs(w - (room.right - room.left)) < view(SNAP)
    w = Math.max(MIN_SIZE, Math.min(widest, w))
    h = Math.max(MIN_SIZE, h)
    const style: Style = { ...fixed }
    if (sizesX) style.width = fill ? "100%" : round(w)
    if (sizesY) style.height = round(h)
    return {
      edit: { style, ...(sizesX && el.dataset.kit === "1" && tagOf(el) === "Button" ? { props: { fullWidth: true } } : {}) },
      label: `${fill ? "Fill" : Math.round(w)} × ${Math.round(sizesY ? h : boxOf([el]).bottom - boxOf([el]).top)}`,
      guides: guides.slice(0, 2),
    }
  }
}

function resizerOf(el: HTMLElement, handle: Handle): Resizer {
  const kind = kindOf(el)!
  if (kind === "font" && handle.length === 2) return fontResizer(el)
  if (kind === "size") return sizeResizer(el)
  return boxResizer(el, handle)
}

export function resize(el: HTMLElement, handle: Handle, fromX: number, fromY: number, show: (label?: string) => void, done: (edits: ElementEdit[], step: string) => void): Gesture {
  const step = newStep()
  const at = resizerOf(el, handle)
  // Pulling a left or top handle outward makes it bigger too.
  const signX = handle.includes("w") ? -1 : handle.includes("e") ? 1 : 0
  const signY = handle.includes("n") ? -1 : handle.includes("s") ? 1 : 0
  const c = carrierOf(readLayout(), el)
  const placed = isPlaced(c)
  const from = seenBox(c)
  let last: ElementEdit | null = null
  return {
    move(x, y, { shift }) {
      const r = at((x - fromX) * signX, (y - fromY) * signY, shift)
      last = { eid: el.dataset.eid ?? "", ...r.edit }
      applyEdit(last, step)
      if (placed) {
        // Placed by hand, its opposite side stays where it is, whatever it's pinned to.
        const now = seenBox(c)
        const kept = putAt(c, shifted(now, signX < 0 ? from.right - now.right : from.left - now.left, signY < 0 ? from.bottom - now.bottom : from.top - now.top), false, step)
        last = { ...last, style: { ...last.style, ...kept.style } }
      }
      show(r.label)
      drawGuides(r.guides ?? [])
    },
    end() {
      show()
      drawGuides([])
      if (last) done([last], step)
    },
    cancel() {
      show()
      drawGuides([])
      dropStep(step)
    },
  }
}

/** A double-click on a side goes back to the size of what's inside. */
export function hugContents(el: HTMLElement, handle: Handle): ElementEdit | null {
  const kind = kindOf(el)
  if (handle.length === 2 || !(kind === "box" || kind === "font" || kind === "width")) return null
  const side = handle === "e" || handle === "w" ? "width" : "height"
  return { eid: el.dataset.eid ?? "", style: { [side]: "auto", ...(side === "width" ? { alignSelf: "flex-start" } : {}) } }
}
