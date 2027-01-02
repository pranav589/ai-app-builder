// The order of every rearranged element's children, and putting the DOM in
// it. React doesn't know about the moves: the saved source makes them real.

import type { SlotRef } from "@app/shared/preview/protocol"
import { scopeOf, type Container, type Slot, type Tree } from "./tree"

const GONE = "data-pv-gone"

/** By eid, the children of each element rearranged since the last save. */
let lists = new Map<string, SlotRef[]>()

export const refOf = (s: Slot): SlotRef => ({ eid: s.container.eid, index: s.index })
export const sameRef = (a: SlotRef, b: SlotRef) => a.eid === b.eid && a.index === b.index

export const listOf = (c: Container): SlotRef[] => lists.get(c.eid) ?? (c.of ? [] : c.slots.map(refOf))
export const arrangement = () => new Map(lists)
export const forgetArrangement = () => {
  lists = new Map()
}

/** The elements a slot can move among, by eid: one rendering of the JSX both are written in. */
export function peersOf(tree: Tree, c: Container): Map<string, Container> {
  const scope = scopeOf(c)
  return new Map(tree.containers.filter((o) => scopeOf(o) === scope).map((o) => [o.eid, o]))
}

/** The slots now in `c`, in order, wherever they came from. */
export function slotsIn(peers: Map<string, Container>, c: Container): Slot[] {
  return listOf(c).flatMap((ref) => peers.get(ref.eid)?.slots[ref.index] ?? [])
}

/** Where a slot is now, or null once deleted. */
export function holderOf(peers: Map<string, Container>, slot: Slot): Container | null {
  const ref = refOf(slot)
  for (const c of peers.values()) if (listOf(c).some((r) => sameRef(r, ref))) return c
  return null
}

/** Puts the DOM in the given order, in every rendering of each element (a card used three times changes three times). */
export function arrange(tree: Tree, next: Map<string, SlotRef[]>) {
  // An element only in the old arrangement goes back to its source order.
  const touched = new Set([...lists.keys(), ...next.keys()])
  lists = new Map(next)
  const kept = new Set([...lists.values()].flat().map((r) => `${r.eid}#${r.index}`))
  for (const c of tree.containers) {
    // A duplicate nobody lists anymore isn't React's to keep in place.
    if (c.of) for (const s of c.slots) if (!kept.has(`${c.eid}#${s.index}`)) for (const n of s.nodes) n.remove()
    if (c.of || !touched.has(c.eid)) continue
    const host = c.slots.find((s) => s.host)?.host
    if (!host) continue
    for (const s of c.slots) for (const n of s.nodes) n.toggleAttribute(GONE, lists.has(c.eid) && !kept.has(`${c.eid}#${s.index}`))
    const own = new Set(c.slots.flatMap((s) => s.nodes))
    const kids = tree.kids.get(host) ?? []
    // What the component itself draws after its children stays after them.
    let before: Node | null = kids.slice(kids.findLastIndex((k) => own.has(k)) + 1)[0] ?? null
    for (const node of slotsIn(peersOf(tree, c), c).flatMap((s) => s.nodes).reverse()) {
      if (node.parentNode !== host || node.nextSibling !== before) host.insertBefore(node, before)
      before = node
    }
  }
}

/** React keeps updating a tree it thinks it arranged: its own inserts and removals have to survive a node being elsewhere. */
export function tolerateMoves() {
  const proto = Node.prototype as Node & { __pvMoves?: boolean }
  if (proto.__pvMoves) return
  proto.__pvMoves = true
  const { removeChild, insertBefore } = proto
  proto.removeChild = function <T extends Node>(this: Node, child: T): T {
    return removeChild.call(child.parentNode ?? this, child) as T
  }
  proto.insertBefore = function <T extends Node>(this: Node, node: T, ref: Node | null): T {
    return insertBefore.call(ref?.parentNode ?? this, node, ref) as T
  }
  const style = document.createElement("style")
  // A handle is easier to catch than it looks.
  style.textContent = `[${GONE}]{display:none!important}[data-pv-unplaced]{display:none!important}[data-pv-lifted]{opacity:0!important}[data-pv-selected],[data-pv-selected] *{touch-action:none}.pv-handle::before{content:"";position:absolute;inset:var(--pv-reach)}`
  document.head.appendChild(style)
}
