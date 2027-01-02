// Dragging the space in an element: between its children (gap) and around
// them (padding). Each has a small pink grip, shown while the pointer is in
// the selection.

import { elementKind } from "@app/shared/preview/element-names"
import { hasOwnSpacing } from "@app/shared/preview/kit-props"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { applyEdit } from "./apply"
import { tagOf } from "./describe"
import { px, round, type Style } from "./place"
import { drawSpaces, view, type SpaceMark } from "./overlay"
import type { Gesture, Keys } from "./pointer"
import { dropStep, newStep } from "./steps"
import { boxOf } from "./tree"

const SIDES = ["top", "right", "bottom", "left"] as const
type Side = (typeof SIDES)[number]
type What = "gap" | Side
const OPPOSITE: Record<Side, Side> = { top: "bottom", bottom: "top", left: "right", right: "left" }
const KEYS = { top: "paddingTop", right: "paddingRight", bottom: "paddingBottom", left: "paddingLeft" } as const

const MAX_DOWN = 200
const MAX_ACROSS = 120
/** Smaller than this (as shown), an element would be all grips. */
const ROOM = 44
const MAX_GAPS = 24

/** Which spaces of an element can be changed. */
function spacingOf(el: HTMLElement): { gap: boolean; padding: boolean } {
  const tag = tagOf(el)
  if (el.dataset.kit === "1") return { gap: hasOwnSpacing(tag), padding: hasOwnSpacing(tag) }
  const kind = elementKind(tag)
  // A list or scroll view has its spacing on what's scrolled, not on itself.
  if (!(kind === "container" || kind === "button") || /List$|ScrollView$/.test(tag)) return { gap: false, padding: false }
  // A SafeAreaView's padding is the phone's own edges.
  return { gap: true, padding: tag !== "SafeAreaView" }
}

const isRow = (cs: CSSStyleDeclaration) => cs.flexDirection.startsWith("row")
const inFlow = (el: HTMLElement) =>
  [...el.children].filter((c) => {
    const r = c.getBoundingClientRect()
    return r.width > 0 && r.height > 0 && !/absolute|fixed/.test(getComputedStyle(c).position)
  })

/** Every space of an element there's a grip for. */
function marksOf(el: HTMLElement): SpaceMark[] {
  const can = spacingOf(el)
  const cs = getComputedStyle(el)
  const b = boxOf([el])
  const inner = { left: b.left + px(cs.borderLeftWidth), right: b.right - px(cs.borderRightWidth), top: b.top + px(cs.borderTopWidth), bottom: b.bottom - px(cs.borderBottomWidth) }
  const content = { left: inner.left + px(cs.paddingLeft), right: inner.right - px(cs.paddingRight), top: inner.top + px(cs.paddingTop), bottom: inner.bottom - px(cs.paddingBottom) }
  const marks: SpaceMark[] = []

  if (can.padding && b.right - b.left >= view(ROOM) && b.bottom - b.top >= view(ROOM)) {
    // Far enough in from the edge to leave the resize handle there alone.
    const clear = view(12)
    const [midX, midY] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2]
    marks.push(
      { what: "top", region: { ...inner, bottom: content.top }, x: midX, y: Math.max(b.top + clear, (inner.top + content.top) / 2), axis: "y" },
      { what: "bottom", region: { ...inner, top: content.bottom }, x: midX, y: Math.min(b.bottom - clear, (inner.bottom + content.bottom) / 2), axis: "y" },
      { what: "left", region: { ...inner, right: content.left }, x: Math.max(b.left + clear, (inner.left + content.left) / 2), y: midY, axis: "x" },
      { what: "right", region: { ...inner, left: content.right }, x: Math.min(b.right - clear, (inner.right + content.right) / 2), y: midY, axis: "x" }
    )
  }

  // Spread or wrapped children are apart by more than the gap says.
  if (can.gap && cs.display === "flex" && cs.flexWrap === "nowrap" && !cs.justifyContent.startsWith("space-") && cs.rowGap === cs.columnGap) {
    const row = isRow(cs)
    const boxes = inFlow(el).map((c) => boxOf([c])).sort((p, q) => (row ? p.left - q.left : p.top - q.top))
    for (let i = 0; i < Math.min(boxes.length - 1, MAX_GAPS); i++) {
      const [from, to] = row ? [boxes[i].right, boxes[i + 1].left] : [boxes[i].bottom, boxes[i + 1].top]
      const region = row ? { ...content, left: from, right: Math.max(from, to) } : { ...content, top: from, bottom: Math.max(from, to) }
      marks.push({ what: "gap", region, x: (region.left + region.right) / 2, y: (region.top + region.bottom) / 2, axis: row ? "x" : "y" })
    }
  }
  return marks
}

const valueOf = (el: HTMLElement, what: What) => px(getComputedStyle(el)[what === "gap" ? "rowGap" : KEYS[what]])

/** The spaces being dragged. */
let dragged: { what: What; lit: What[] } | null = null
export const gripAt = (t: EventTarget | null): What | null => (t instanceof HTMLElement ? ((t.dataset.space as What | undefined) ?? null) : null)

/** Draws the grips of the selection, if the pointer is in it; `over` is the grip under the pointer. */
export function drawSpacing(el: HTMLElement | null, pointer: { x: number; y: number } | null, over: What | null) {
  if (!el?.isConnected) return drawSpaces([], [])
  const b = boxOf([el])
  const near = pointer && pointer.x >= b.left && pointer.x <= b.right && pointer.y >= b.top && pointer.y <= b.bottom
  if (!near && !dragged) return drawSpaces([], [])
  const what = dragged?.what ?? over
  const marks = marksOf(el)
  drawSpaces(dragged ? marks.filter((m) => dragged!.lit.includes(m.what as What)) : marks, dragged?.lit ?? (what ? [what] : []), what ? String(Math.round(valueOf(el, what))) : undefined)
}

/** How far what's around `el` reaches past the right of the screen, more than it already did. */
function overflowFrom(el: HTMLElement): () => number {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflowX) && n.scrollWidth > n.clientWidth) return () => 0
  const reach = () => Math.max(...[el, ...inFlow(el), ...(el.parentElement?.children ?? [])].map((n) => n.getBoundingClientRect().right))
  const limit = Math.max(window.innerWidth, reach())
  return () => reach() - limit
}

export function dragSpace(el: HTMLElement, what: What, fromX: number, fromY: number, done: (edits: ElementEdit[], step: string) => void): Gesture {
  const step = newStep()
  const eid = el.dataset.eid ?? ""
  const across = what === "gap" ? isRow(getComputedStyle(el)) : what === "left" || what === "right"
  const start = valueOf(el, what)
  const before = Object.fromEntries(SIDES.map((s) => [s, valueOf(el, s)])) as Record<Side, number>
  const overflow = across ? overflowFrom(el) : () => 0
  const inward = what === "right" || what === "bottom" ? -1 : 1
  const touched = new Set<Side>()
  let last: ElementEdit | null = null

  const sidesFor = ({ alt, shift }: Keys): Side[] => (what === "gap" ? [] : alt && shift ? [...SIDES] : alt ? [what, OPPOSITE[what]] : [what])
  const set = (value: number, sides: Side[]) => {
    if (what === "gap") last = { eid, style: { gap: round(value) } }
    else {
      for (const s of sides) touched.add(s)
      // A side that was along for a while goes back to what it was.
      const style: Style = {}
      for (const s of touched) style[KEYS[s]] = round(sides.includes(s) ? value : before[s])
      last = { eid, style }
    }
    applyEdit(last, step)
  }

  dragged = { what, lit: what === "gap" ? ["gap"] : [what] }
  return {
    move(x, y, keys) {
      const sides = sidesFor(keys)
      dragged = { what, lit: what === "gap" ? ["gap"] : sides }
      const by = Math.round((across ? x - fromX : y - fromY) * inward)
      set(Math.max(0, Math.min(Math.max(start, across ? MAX_ACROSS : MAX_DOWN), start + by)), sides)
      // It stops where what's around it still fits on the screen.
      for (let i = 0; i < MAX_ACROSS && overflow() > 0.5 && valueOf(el, what) > 0; i++) set(valueOf(el, what) - 1, sides)
    },
    end() {
      dragged = null
      if (last) done([last], step)
    },
    cancel() {
      dragged = null
      dropStep(step)
    },
  }
}
