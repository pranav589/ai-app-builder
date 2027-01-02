// Where an element is put by hand: an offset from its place in the layout, or
// a fixed spot in the element it's in. Everything here measures after it
// changes something, so the element lands exactly where it was dropped.

import { elementKind } from "@app/shared/preview/element-names"
import type { ElementEdit } from "@app/shared/preview/protocol"
import { applyEdit, placedNode } from "./apply"
import { tagOf } from "./describe"
import { boxOf, unitOf, type Box, type Slot, type Tree } from "./tree"

export type Style = Record<string, string>
export const px = (v: string) => parseFloat(v) || 0
export const round = (n: number) => `${Math.round(n)}px`

/** How far off the middle still counts as centered. */
const CENTERED = 1.5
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

export const shifted = (b: Box, dx: number, dy: number): Box => ({ left: b.left + dx, right: b.right + dx, top: b.top + dy, bottom: b.bottom + dy })

/** Puts an element at `want`, in the element it's in now. `float` takes it out of the layout there, so the others close up. */
export function putAt(c: Carrier, want: Box, float: boolean, step: string): ElementEdit {
  const { node, eid } = c
  const before = boxOf([node])
  const seen = seenBox(c)
  const cs = getComputedStyle(node)
  const absolute = float || cs.position === "absolute"
  const column = getComputedStyle(node.parentElement!).flexDirection === "column"
  const style: Style = {}
  const set = (more: Style) => {
    Object.assign(style, more)
    applyEdit({ eid, style: more }, step)
  }
  const at = (value: string) => (value === "auto" || float ? 0 : px(value))
  let left = at(cs.left)
  let top = at(cs.top)
  const text = isText(c)
  // As wide as its column, its empty part would be pushed off the screen along with the words.
  const hugged = !absolute && column && (text || cs.alignSelf === "center")
  set({ ...(float ? { position: "absolute" } : {}), ...(hugged ? { alignSelf: "flex-start" } : {}), ...(Number(cs.zIndex) > 0 ? {} : { zIndex: "1" }), left: round(left), top: round(top) })

  // Out of the layout it's no longer stretched by it.
  const now = boxOf([node])
  const [w, h] = [before.right - before.left, before.bottom - before.top]
  if (absolute && text) {
    if (now.bottom - now.top > h + 1) set({ width: round(Math.ceil((seen.right - seen.left) * FONT_SLACK) + 1) })
  } else if (absolute) {
    if (Math.abs(now.right - now.left - w) > 1) set({ width: round(w) })
    if (c.el.dataset.kit !== "1" && Math.abs(now.bottom - now.top - h) > 1) set({ height: round(h) })
  }

  const landed = seenBox(c)
  left += want.left - landed.left
  top += want.top - landed.top
  const parent = boxOf([node.parentElement!])
  const ps = getComputedStyle(node.parentElement!)
  const middle = (parent.left + px(ps.paddingLeft) + parent.right - px(ps.paddingRight)) / 2
  // Centered stays centered on every phone.
  if (hugged && Math.abs((want.left + want.right) / 2 - middle) < CENTERED) {
    left = 0
    set({ alignSelf: "center" })
  }
  set({ left: round(left), top: round(top) })
  return { eid, style }
}

/** Gives an element back to the layout. */
export function unplace(c: Carrier, step: string): ElementEdit {
  // The width it was given to keep its size outside the layout.
  const keys = ["position", "left", "top", "zIndex", "alignSelf", ...(getComputedStyle(c.node).position === "absolute" ? ["width"] : [])]
  const edit: ElementEdit = { eid: c.eid, style: Object.fromEntries(keys.map((k) => [k, ""])) }
  applyEdit(edit, step)
  return edit
}
