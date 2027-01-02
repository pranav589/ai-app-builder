// Duplicates, before they're saved: copies of an element's nodes that React
// knows nothing about, described the way the tree describes what it rendered,
// so they can be dragged, resized and duplicated like anything else.

import { copyEid, splitEid } from "@app/shared/preview/eid"
import type { ElementEdit, SlotRef } from "@app/shared/preview/protocol"
import { arrange, arrangement, holderOf, listOf, refOf, peersOf, sameRef } from "./arrange"
import { moduleStore } from "../bridge"
import { copyLook } from "./live"
import { outermostByLine } from "./source"
import { fileOf, readTree, unitOf, type Container, type Slot, type Tree } from "./tree"

/** One rendering of a duplicate, as the part it adds to the tree. */
type Copy = Tree & {
  /** The containers that only name where children came from, with the element that one is in on screen. */
  names: { of: string; host: HTMLElement | null; container: Container }[]
}
let copies: Copy[] = []
let count = 0

export function forgetCopies() {
  for (const c of copies) for (const { container } of c.names) for (const s of container.slots) for (const n of s.nodes) n.remove()
  copies = []
}

const hostOf = (c: Container) => c.slots.find((s) => s.host)?.host ?? null

/** What's on screen: what React rendered, and the duplicates. */
export function readLayout(): Tree {
  const tree = readTree()
  for (const copy of copies) {
    // React may have rendered what a duplicate stands in again: it belongs to the element there now.
    for (const n of copy.names) n.container.of = tree.containers.find((c) => c.eid === n.of && hostOf(c) === n.host)
    if (copy.names.some((n) => !n.container.of)) continue
    tree.containers.push(...copy.containers)
    for (const [n, s] of copy.slotOf) tree.slotOf.set(n, s)
    for (const [n, k] of copy.kids) tree.kids.set(n, k)
  }
  return tree
}

/**
 * Whether an element is written in the same JSX as `eid`: then a copy has one
 * of its own. What a component draws inside itself stays that component's,
 * the same one in each place it's used.
 */
function writtenWith(eid: string): (other: string) => boolean {
  const file = fileOf(eid)
  const at = outermostByLine(moduleStore.get().modules[file] ?? "")
  const of = (e: string) => at.get(Number(/:(\d+):[^:]+$/.exec(e)?.[1]))
  return (other) => fileOf(other) === file && of(other) === of(eid)
}

/** Copies one rendering of a slot. `rename` gives an id as it is in the copy. */
function copySlot(tree: Tree, slot: Slot, rename: (eid: string) => string): { copy: Copy; nodes: Map<Element, HTMLElement> } {
  const nodes = new Map<Element, HTMLElement>()
  for (const n of slot.nodes) {
    const clone = n.cloneNode(true) as HTMLElement
    const from = [n, ...n.querySelectorAll<HTMLElement>("*")]
    const to = [clone, ...clone.querySelectorAll<HTMLElement>("*")]
    from.forEach((f, i) => nodes.set(f, to[i]))
  }
  for (const n of nodes.values()) {
    const { eid } = n.dataset
    if (eid) n.dataset.eid = rename(eid)
    n.removeAttribute("data-pv-selected")
    n.removeAttribute("data-pv-lifted")
  }

  const copy: Copy = { containers: [], slotOf: new Map(), kids: new Map(), names: [] }
  const made = new Map<Container, Container>()
  const containerOf = (c: Container): Container => {
    const known = made.get(c)
    if (known) return known
    const host = hostOf(c)
    const inside = !!host && nodes.has(host)
    const container: Container = { eid: rename(c.eid), slots: [], slot: null, fixed: c.fixed }
    made.set(c, container)
    copy.containers.push(container)
    container.slots = c.slots.map((s) => {
      const own = s.nodes.flatMap((n) => nodes.get(n) ?? [])
      return { container, index: s.index, kind: s.kind, eid: s.eid && rename(s.eid), nodes: own, host: own.length || inside ? ((s.host && nodes.get(s.host)) ?? s.host) : null }
    })
    const real = c.of ?? c
    // A duplicate inside what's copied belongs to the copy of the element it was in.
    if (inside && c.of) container.of = containerOf(real)
    else if (inside) {
      container.slot = c.slot && slotOf(c.slot)
      if (c.within) container.within = containerOf(c.within)
    }
    else {
      // Its children were copied but it wasn't: where they can go is up to the one on screen.
      container.of = real
      copy.names.push({ of: real.eid, host: hostOf(real), container })
    }
    return container
  }
  const slotOf = (s: Slot) => containerOf(s.container).slots[s.index]
  for (const [from, to] of nodes) {
    const s = tree.slotOf.get(from)
    if (s) copy.slotOf.set(to, slotOf(s))
    const kids = tree.kids.get(from)
    if (kids) copy.kids.set(to, kids.flatMap((k) => nodes.get(k) ?? []))
  }
  return { copy, nodes }
}

export type Duplicate = {
  /** The layout with the duplicate in it. */
  tree: Tree
  slot: Slot
  /** The copy of each node that was copied. */
  nodes: Map<Element, HTMLElement>
  /** Gives the copies the changes made so far to what they're copies of. */
  edits: ElementEdit[]
}

/** Puts a copy of a slot beside it, in every rendering of it. Null when it isn't anywhere. */
export function duplicate(tree: Tree, slot: Slot, side: "before" | "after"): Duplicate | null {
  const holder = holderOf(peersOf(tree, slot.container), slot)
  if (!holder) return null
  // What's duplicated can have duplicates in it already: each set gets its own new name.
  const names = new Map<string, string>()
  const own = writtenWith(slot.container.eid)
  const rename = (eid: string) => {
    if (!own(eid)) return eid
    const { copy } = splitEid(eid)
    if (!names.has(copy)) names.set(copy, `c${++count}`)
    return copyEid(eid, names.get(copy)!)
  }
  const ref = refOf(slot)
  const renamed = (r: SlotRef): SlotRef => ({ eid: rename(r.eid), index: r.index })

  let nodes = new Map<Element, HTMLElement>()
  const edits = new Map<string, ElementEdit>()
  const inside = new Set<string>()
  const made: Copy[] = []
  for (const c of tree.containers) {
    if (c.eid !== ref.eid || !c.slots[ref.index]?.nodes.length) continue
    const one = copySlot(tree, c.slots[ref.index], rename)
    made.push(one.copy)
    if (c === slot.container) nodes = one.nodes
    for (const [from, to] of one.nodes) {
      const eid = (from as HTMLElement).dataset.eid
      if (!eid || to.dataset.eid === eid) continue
      edits.set(eid, { eid: to.dataset.eid!, copyOf: eid })
      copyLook(eid, to.dataset.eid!)
    }
    for (const o of tree.containers) {
      const host = hostOf(o)
      if (host && one.nodes.has(host)) inside.add(o.eid)
    }
  }

  const next = arrangement()
  // Whatever was rearranged inside is that way in the copy too.
  for (const eid of inside) {
    const list = next.get(eid)
    if (list && rename(eid) !== eid) next.set(rename(eid), list.map(renamed))
  }
  const list = [...listOf(holder)]
  list.splice(list.findIndex((r) => sameRef(r, ref)) + (side === "after" ? 1 : 0), 0, renamed(ref))
  next.set(holder.eid, list)

  copies.push(...made)
  const layout = readLayout()
  arrange(layout, next)
  const copied = nodes.get(slot.nodes[0])
  const placed = copied && layout.slotOf.get(copied)
  return placed ? { tree: layout, slot: placed, nodes, edits: [...edits.values()] } : null
}

/** Puts a copy of each element after it: the copies, the nodes they're made of and the edits they come with. Null, changing nothing, when one can't be copied. */
export function duplicateAll(els: HTMLElement[]): { copies: HTMLElement[]; nodes: HTMLElement[]; edits: ElementEdit[] } | null {
  const before = arrangement()
  const out = { copies: [] as HTMLElement[], nodes: [] as HTMLElement[], edits: [] as ElementEdit[] }
  for (const el of els) {
    // Each copy changes the layout the next one is made in.
    const tree = readLayout()
    const unit = unitOf(tree, el)
    const copy = unit && duplicate(tree, unit, "after")
    const twin = copy?.nodes.get(el)
    if (!copy || !twin) {
      arrange(readLayout(), before)
      return null
    }
    out.copies.push(twin)
    out.nodes.push(...copy.slot.nodes)
    out.edits.push(...copy.edits)
  }
  return out
}
