// What's selected: one element, which the panel then shows, or several, which
// are moved, lined up, duplicated and deleted together.

import { post } from "../bridge"
import { around } from "./align"
import { readLayout } from "./copies"
import { describe, parentOf } from "./describe"
import { note } from "./overlay"
import { carrierOf, isPlaced, pinsOf } from "./place"
import { boxOf } from "./tree"

const MARK = "data-pv-selected"

/** The one element selected, or null when none or several are. */
export let selected: HTMLElement | null = null
/** The elements selected together: none, or at least two. */
export let many: HTMLElement[] = []
export const chosen = (): HTMLElement[] => (selected ? [selected] : many)

function mark(one: HTMLElement | null, several: HTMLElement[]) {
  for (const el of chosen()) el.removeAttribute(MARK)
  selected = one
  many = several
  for (const el of chosen()) el.setAttribute(MARK, "")
}

export function select(el: HTMLElement | null, tapped: EventTarget | null = null) {
  mark(el, [])
  if (!el) return
  const c = carrierOf(readLayout(), el)
  const inside = !!parentOf(el)
  post({ kind: "select", element: { ...describe(el, tapped instanceof Element ? tapped : null), placed: inside && isPlaced(c), pins: inside ? pinsOf(c) : { x: null, y: null } } })
}

/** Tells the host how many are selected and where. */
export function postMany() {
  const b = around(many.map((el) => boxOf([el])))
  post({ kind: "select-many", count: many.length, rect: { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } })
}

/** Selects several elements. Only one of those the same code draws counts, and none inside another. */
export function selectMany(els: HTMLElement[]) {
  const seen = new Set<string>()
  const distinct = els.filter((el) => {
    const eid = el.dataset.eid ?? ""
    return !seen.has(eid) && seen.add(eid) && !els.some((o) => o !== el && o.contains(el))
  })
  if (distinct.length > 1) {
    mark(null, distinct)
    return postMany()
  }
  select(distinct[0] ?? null)
  if (!distinct.length) post({ kind: "deselect" })
}

/** Adds an element to the selection, or takes it out. */
export function toggle(el: HTMLElement) {
  const now = chosen()
  if (now.includes(el)) return selectMany(now.filter((o) => o !== el))
  if (now.some((o) => o.dataset.eid === el.dataset.eid)) return note("These are drawn by the same code, so they already move together", el)
  // The screen itself can't be moved along with what's in it.
  selectMany([...now.filter((o) => parentOf(o) && !o.contains(el) && !el.contains(o)), el])
}

/** The app rendered again from scratch: the same elements are new nodes. */
export function findAgain() {
  if (chosen().every((el) => el.isConnected)) return
  const found = chosen().flatMap((el) => (el.isConnected ? [el] : [...document.querySelectorAll<HTMLElement>(`[data-eid="${CSS.escape(el.dataset.eid ?? "")}"]`)].slice(0, 1)))
  if (selected) {
    if (found[0]) select(found[0])
  } else if (found.length) selectMany(found)
}
