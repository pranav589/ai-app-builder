// Where an element is put by hand: an offset from its place in the layout, or
// a fixed spot in the element it's in. Everything here measures after it
// changes something, so the element lands exactly where it was dropped.

import { elementKind } from "@app/shared/preview/element-names"
import type { ElementEdit, Pin, Pins } from "@app/shared/preview/protocol"
import { applyEdit, placedNode } from "./apply"
import { tagOf } from "./describe"
import { boxOf, unitOf, type Box, type Slot, type Tree } from "./tree"

export type Style = Record<string, string>
export const px = (v: string) => parseFloat(v) || 0
export const round = (n: number) => `${Math.round(n)}px`

/** How far off the middle still counts as centered. */
const CENTERED = 1.5
/** How close to the right side something dropped belongs to it. */
const AT_SIDE = 32
/** Room for a phone's own font to be a little wider than the preview's before the last word wraps. */
const FONT_SLACK = 1.05

/** What a place is written on: the element itself, or what only wraps it, such as an entrance animation. */
export type Carrier = {
  el: HTMLElement
  node: HTMLElement
  eid: string
  /** Its place in the source, when it can go somewhere else. */
  slot: Slot | null
}

export function carrierOf(tree: Tree, el: HTMLElement): Carrier {
  const unit = unitOf(tree, el)
  const only = unit?.nodes.length === 1 ? unit.nodes[0] : null
  if (unit && only && unit.eid && only.dataset.eid === unit.eid) return { el, node: placedNode(only), eid: unit.eid, slot: unit }
  return { el, node: placedNode(el), eid: el.dataset.eid ?? "", slot: null }
}

/** Whether someone put it where it is, so it can go back to the layout's place for it. */
export function isPlaced({ node }: Carrier): boolean {
  const cs = getComputedStyle(node)
  return cs.position === "absolute" || (cs.position === "relative" && (px(cs.left) !== 0 || px(cs.top) !== 0))
}

const isText = (c: Carrier) => elementKind(tagOf(c.el)) === "text" && !c.el.children.length

/** The box a person sees: a text's is its words, however wide the line they're on is. */
export function seenBox(c: Carrier): Box {
  const box = boxOf([c.node])
  if (!isText(c)) return box
  const range = document.createRange()
  range.selectNodeContents(c.el)
  const words = range.getBoundingClientRect()
  return words.width ? { ...box, left: Math.max(box.left, words.left), right: Math.min(box.right, words.right) } : box
}

const inColumn = (node: HTMLElement) => getComputedStyle(node.parentElement!).flexDirection === "column"

/** A style as it was written, such as `50%` or `auto`: the computed one is always in pixels. */
const written = (node: HTMLElement, name: string) =>
  String((node as { computedStyleMap?: () => { get: (n: string) => unknown } }).computedStyleMap?.().get(name) ?? (node.style.getPropertyValue(name) || "auto"))

const ALIGN_SELF = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" } as const

/** What an element keeps its distance from. In the layout that's only up to it sideways in a column. */
export function pinsOf(c: Carrier): Pins {
  const { node } = c
  const cs = getComputedStyle(node)
  if (cs.position === "absolute") {
    const pin = (from: string, to: string): Pin => {
      const [a, b] = [written(node, from), written(node, to)]
      if (a === "50%") return "center"
      return b === "auto" ? "start" : a === "auto" ? "end" : "stretch"
    }
    return { x: pin("left", "right"), y: pin("top", "bottom") }
  }
  if (!inColumn(node)) return { x: null, y: null }
  const self = cs.alignSelf === "auto" ? getComputedStyle(node.parentElement!).alignItems : cs.alignSelf
  // Chrome says `flow-end` for `flex-end`.
  const known = (["start", "center", "end"] as const).find((p) => self.endsWith(p))
  const [box, room] = [boxOf([node]), roomOf(node)]
  const fills = !isText(c) && Math.abs(box.right - box.left - (room.right - room.left)) < 2
  return { x: known ?? (fills ? "stretch" : "start"), y: null }
}

/** The inside of an element: what its children are placed from. */
function insideOf(el: HTMLElement, padded: boolean): Box {
  const b = boxOf([el])
  const cs = getComputedStyle(el) as unknown as Record<string, string>
  const by = (side: string) => px(cs[`border${side}Width`]) + (padded ? px(cs[`padding${side}`]) : 0)
  return { left: b.left + by("Left"), right: b.right - by("Right"), top: b.top + by("Top"), bottom: b.bottom - by("Bottom") }
}
/** The room an element has in the one it's in. */
export const roomOf = (node: HTMLElement): Box => insideOf(node.parentElement!, true)

const middle = (a: number, b: number) => (a + b) / 2

/** The side something dropped at `want` belongs to, so it looks as placed on a wider phone too. */
function sideOf(want: Box, room: Box): Pin {
  if (Math.abs(middle(want.left, want.right) - middle(room.left, room.right)) < CENTERED) return "center"
  const right = room.right - want.right
  return right < AT_SIDE && right < want.left - room.left ? "end" : "start"
}

/**
 * Puts an element at `want`, in the element it's in now. `float` takes it out
 * of the layout there, so the others close up. It keeps what it's pinned to,
 * unless `pins` says otherwise.
 */
export function putAt(c: Carrier, want: Box, float: boolean, step: string, pins: Partial<Pins> = {}): ElementEdit {
  const { node, eid } = c
  const style: Style = {}
  const set = (more: Style) => {
    Object.assign(style, more)
    applyEdit({ eid, style: more }, step)
  }
  const cs = getComputedStyle(node)
  const raise: Style = Number(cs.zIndex) > 0 ? {} : { zIndex: "1" }
  const at = (value: string) => (value === "auto" || float ? 0 : px(value))
  let left = at(cs.left)
  let top = at(cs.top)
  const land = () => {
    const landed = seenBox(c)
    left += want.left - landed.left
    top += want.top - landed.top
    set({ left: round(left), top: round(top) })
  }
  const width = () => boxOf([node]).right - boxOf([node]).left
  const before = boxOf([node])
  const was = pinsOf(c)
  const fills = pins.x === "stretch" && c.el.dataset.kit === "1" && tagOf(c.el) === "Button"
  const done = (): ElementEdit => {
    // A button is as wide as its words unless told otherwise.
    if (!fills) return { eid, style }
    applyEdit({ eid, props: { fullWidth: true } }, step)
    return { eid, style, props: { fullWidth: true } }
  }

  if (!float && cs.position !== "absolute") {
    const column = was.x !== null
    const text = isText(c)
    if (column && pins.x === "stretch") {
      set({ alignSelf: "stretch", width: "", left: "", ...raise })
      return done()
    }
    const pin = pins.x ?? was.x
    // As wide as its column, its empty part would be pushed off the screen along with the words.
    const hugs = column && (!!pins.x || text || cs.alignSelf === "center")
    set({
      ...(hugs ? { alignSelf: ALIGN_SELF[pin!] } : {}),
      ...(pins.x && was.x === "stretch" ? { width: round(before.right - before.left) } : {}),
      ...raise, left: round(left), top: round(top),
    })
    land()
    const room = roomOf(node)
    // Centered stays centered on every phone.
    if (hugs && !pins.x && pin === "start" && sideOf(want, room) === "center") {
      left = 0
      set({ alignSelf: "center", left: "0px" })
    }
    return done()
  }

  const seen = seenBox(c)
  const [w, h] = [before.right - before.left, before.bottom - before.top]
  const loose = float ? { x: null, y: null } : was
  // Placed from the top left first, whatever it's pinned to.
  set({
    ...(float ? { position: "absolute" } : {}), ...raise, left: round(left), top: round(top),
    ...(loose.x === "center" ? { marginInlineStart: "" } : loose.x === "end" ? { right: "" } : loose.x === "stretch" ? { right: "", width: round(w) } : {}),
    ...(loose.y === "center" ? { marginBlockStart: "" } : loose.y === "end" || loose.y === "stretch" ? { bottom: "" } : {}),
  })
  // Out of the layout it's no longer stretched by it.
  const now = boxOf([node])
  if (isText(c)) {
    if (now.bottom - now.top > h + 1) set({ width: round(Math.ceil((seen.right - seen.left) * FONT_SLACK) + 1) })
  } else {
    if (Math.abs(width() - w) > 1) set({ width: round(w) })
    if (c.el.dataset.kit !== "1" && Math.abs(now.bottom - now.top - h) > 1) set({ height: round(h) })
  }
  land()

  const placed = boxOf([node])
  const inside = insideOf(node.parentElement!, false)
  /** Holds it by something else, in the same spot: what it's off by after that is its own margin. */
  const hold = (name: string, by: number, more: Style, off: (b: Box) => number) => {
    set({ ...more, [name]: round(by) })
    const miss = off(boxOf([node]))
    if (Math.abs(miss) >= 1) set({ [name]: round(by + miss) })
  }
  const x = pins.x ?? loose.x ?? sideOf(want, roomOf(node))
  const y = pins.y ?? loose.y ?? "start"
  if (x === "center") hold("marginInlineStart", placed.left - middle(inside.left, inside.right), { left: "50%" }, (b) => placed.left - b.left)
  else if (x === "end") hold("right", inside.right - placed.right, { left: "" }, (b) => b.right - placed.right)
  else if (x === "stretch") {
    // Words keep some room, or the last one would wrap.
    const slack = isText(c) ? Math.ceil(width() * (FONT_SLACK - 1)) + 1 : 0
    hold("right", inside.right - placed.right - slack, { width: "" }, (b) => b.right - placed.right - slack)
  }
  if (y === "center") hold("marginBlockStart", placed.top - middle(inside.top, inside.bottom), { top: "50%" }, (b) => placed.top - b.top)
  else if (y === "end") hold("bottom", inside.bottom - placed.bottom, { top: "" }, (b) => b.bottom - placed.bottom)
  return done()
}

/** Gives an element back to the layout. */
export function unplace(c: Carrier, step: string): ElementEdit {
  // The width it was given to keep its size outside the layout.
  const keys = ["position", "left", "top", "zIndex", "alignSelf", ...(getComputedStyle(c.node).position === "absolute" ? ["width", "right", "bottom", "marginInlineStart", "marginBlockStart"] : [])]
  const edit: ElementEdit = { eid: c.eid, style: Object.fromEntries(keys.map((k) => [k, ""])) }
  applyEdit(edit, step)
  return edit
}
