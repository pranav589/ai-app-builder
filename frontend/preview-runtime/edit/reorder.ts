// Dragging an element to another place in the layout. The element itself
// stays in the layout, invisible, and holds its new place open as the drag
// goes; what follows the pointer is a copy of it, which nothing can clip.

import type { ElementEdit, SlotRef } from "@app/shared/preview/protocol"
import { arrange, arrangement, holderOf, listOf, peersOf, refOf, sameRef, slotsIn } from "./arrange"
import { duplicate, duplicateAll, readLayout, type Duplicate } from "./copies"
import { EASE, duration, flip, settle } from "./flip"
import { edgeScroll, lift } from "./ghost"
import { drawInto, drawLanding, hide } from "./overlay"
import type { Gesture } from "./pointer"
import { newStep, record } from "./steps"
import { boxOf, canHold, isShown, type Box, type Container, type Slot, type Tree } from "./tree"

/** How long the pointer rests on another element before the drag goes into it: passing over one reorders past it. */
const DWELL_MS = 160

export const within = (b: Box, x: number, y: number) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom
export const hostOf = (c: Container) => c.slots.find(isShown)?.host ?? c.slots.find((s) => s.host)!.host!

/** The edits that turn the arrangement `before` into the one now. */
export function changesSince(tree: Tree, before: Map<string, SlotRef[]>): ElementEdit[] {
  const now = arrangement()
  const out = new Map<string, ElementEdit>()
  for (const c of tree.containers) {
    const list = now.get(c.eid)
    const was = before.get(c.eid) ?? c.slots.map(refOf)
    if (!list || out.has(c.eid) || (list.length === was.length && list.every((r, i) => sameRef(r, was[i])))) continue
    out.set(c.eid, { eid: c.eid, children: { count: c.slots.length, order: list } })
  }
  return [...out.values()]
}

/** Notes a rearrangement as an undoable step. By then the app may have rendered again, so the layout is read anew. */
export function recordArrangement(before: Map<string, SlotRef[]>, step: string) {
  const after = arrangement()
  const show = (lists: Map<string, SlotRef[]>) => {
    const tree = readLayout()
    flip(tree, () => arrange(tree, lists))
  }
  record(step, "arrangement", () => show(before), () => show(after))
}

export type Done = (edits: ElementEdit[], step: string) => void

/** Drags `slot`. When it's a duplicate just made for this, `copied` says what to go back to, and the edits that come with it. */
export function reorder(tree: Tree, slot: Slot, fromX: number, fromY: number, done: Done, copied?: { before: Map<string, SlotRef[]>; start: Box; edits: ElementEdit[] }): Gesture | null {
  const peers = peersOf(tree, slot.container)
  const first = holderOf(peers, slot)
  if (!first) return null
  let holder: Container = first
  const before = copied?.before ?? arrangement()
  const ref = refOf(slot)
  const start = copied?.start ?? boxOf(slot.nodes)
  const from = boxOf(slot.nodes)
  const ghost = lift(slot.nodes, true)
  const scroll = edgeScroll(slot.nodes[0])

  const isIn = (c: Container) => slot.nodes.some((n) => n.contains(hostOf(c)))
  const homes = [...peers.values()].filter((c) => canHold(c) && !isIn(c))

  let x = fromX
  let y = fromY
  let resting: { on: Container; since: number } | null = null
  let skip: Slot | null = null
  let frame = 0

  const place = (into: Container, at: number) => {
    const next = arrangement()
    const from = listOf(holder).filter((r) => !sameRef(r, ref))
    next.set(holder.eid, from)
    const list = into === holder ? from : [...listOf(into)]
    list.splice(at, 0, ref)
    next.set(into.eid, list)
    holder = into
    flip(tree, () => arrange(tree, next))
  }
  /** The place among `into`'s children just before or after one of them. */
  const indexBy = (into: Container, other: Slot, after: boolean) => {
    const list = listOf(into).filter((r) => !sameRef(r, ref))
    return list.findIndex((r) => sameRef(r, refOf(other))) + (after ? 1 : 0)
  }

  /** The innermost element under the pointer that can take this one. */
  const under = (): Container | null => {
    let best: Container | null = null
    for (const c of homes) {
      const host = hostOf(c)
      if (host.getClientRects().length && within(boxOf([host]), x, y) && (!best || hostOf(best).contains(host))) best = c
    }
    return best
  }

  const enter = (into: Container) => {
    const others = slotsIn(peers, into).filter((s) => s !== slot && isShown(s))
    const row = getComputedStyle(hostOf(into)).flexDirection.startsWith("row")
    const next = others.find((s) => {
      const b = boxOf(s.nodes)
      return row ? x < (b.left + b.right) / 2 : y < (b.top + b.bottom) / 2
    })
    if (next) place(into, indexBy(into, next, false))
    else if (others.length) place(into, indexBy(into, others[others.length - 1], true))
    else place(into, 0)
  }

  /** Trades places with a neighbor once the dragged copy covers enough of it. */
  const shuffle = () => {
    const cs = getComputedStyle(hostOf(holder))
    const slots = slotsIn(peers, holder).filter((s) => s === slot || isShown(s))
    const i = slots.indexOf(slot)
    if (cs.flexWrap === "wrap") {
      const over = slots.find((s) => s !== slot && within(boxOf(s.nodes), x, y))
      if (over && over !== skip) place(holder, indexBy(holder, over, slots.indexOf(over) > i))
      // Until the pointer leaves it: a smaller neighbor can still be under it after the trade.
      skip = over ?? null
      return
    }
    const row = cs.flexDirection.startsWith("row")
    const [a, b] = row ? (["left", "right"] as const) : (["top", "bottom"] as const)
    const moved = row ? x - fromX : y - fromY
    const lead = { start: start[a] + moved, end: start[b] + moved }
    // One that can be dropped into gives way later, so there's time to.
    const give = (s: Slot) => (homes.some((c) => c !== holder && s.nodes.some((n) => n.contains(hostOf(c)))) ? 0.75 : 0.5)
    const next = slots[i + 1]
    const prev = slots[i - 1]
    if (next) {
      const n = boxOf(next.nodes)
      if (lead.end > n[a] + (n[b] - n[a]) * give(next) + 2) return place(holder, indexBy(holder, next, true))
    }
    if (prev) {
      const p = boxOf(prev.nodes)
      if (lead.start < p[b] - (p[b] - p[a]) * give(prev) - 2) place(holder, indexBy(holder, prev, false))
    }
  }

  const tick = () => {
    frame = requestAnimationFrame(tick)
    scroll(y)
    ghost.to(start.left - from.left + x - fromX, start.top - from.top + y - fromY)
    const moving = slot.nodes[0].parentElement?.getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect instanceof KeyframeEffect && a.effect.composite === "add")
    // While things are still sliding into place, where they are says nothing.
    if (!moving) {
      const on = under()
      if (!on || on === holder) {
        resting = null
        shuffle()
      } else if (resting?.on !== on) resting = { on, since: performance.now() }
      else if (performance.now() - resting.since > DWELL_MS) {
        resting = null
        enter(on)
      } else if (within(boxOf([hostOf(holder)]), x, y)) shuffle()
    }
    drawLanding(boxOf(slot.nodes))
    if (holder !== first) drawInto(boxOf([hostOf(holder)]))
    else hide("into")
  }
  frame = requestAnimationFrame(tick)

  /** The rest of the way at once: a quick drag is let go before everything between has made room. */
  const finish = () => {
    settle()
    const on = under()
    if (on && on !== holder && !within(boxOf([hostOf(holder)]), x, y)) enter(on)
    for (let left = slotsIn(peers, holder).length; left > 0; left--) {
      settle()
      const at = slotsIn(peers, holder).indexOf(slot)
      shuffle()
      if (slotsIn(peers, holder).indexOf(slot) === at) return
    }
  }

  /** The copy flies to where the element now is, and the element takes over. */
  const land = () => {
    cancelAnimationFrame(frame)
    hide("landing", "into")
    settle()
    ghost.land(boxOf(slot.nodes))
  }

  return {
    move(nx, ny) {
      x = nx
      y = ny
    },
    end() {
      finish()
      land()
      const edits = changesSince(tree, before)
      if (!edits.length) return
      const step = newStep()
      recordArrangement(before, step)
      done([...edits, ...(copied?.edits ?? [])], step)
    },
    cancel() {
      flip(tree, () => arrange(tree, before))
      land()
    },
  }
}

/** Drags a copy off an element, which stays where it is. `made` gets it before the drag starts, and may read the layout: what was read before is out of date then. */
export function dragCopy(tree: Tree, slot: Slot, fromX: number, fromY: number, made: (copy: Duplicate) => void, done: Done): Gesture | null {
  const before = arrangement()
  const start = boxOf(slot.nodes)
  let copy: Duplicate | null = null
  // In the original's own place, which is where the drag starts from; the original makes room.
  flip(tree, () => (copy = duplicate(tree, slot, "before")))
  const c = copy as Duplicate | null
  if (!c) return null
  made(c)
  return reorder(readLayout(), c.slot, fromX, fromY, done, { before, start, edits: c.edits })
}

/** Puts a copy of each element right after it. */
export function duplicateBeside(els: HTMLElement[], select: (copies: HTMLElement[]) => void, done: Done) {
  const before = arrangement()
  const tree = readLayout()
  let all: ReturnType<typeof duplicateAll> = null
  flip(tree, () => (all = duplicateAll(els)))
  const made = all as ReturnType<typeof duplicateAll>
  if (!made) return
  for (const n of made.nodes) n.animate([{ opacity: 0 }, { opacity: 1 }], { duration: duration(180), easing: EASE })
  made.nodes[0].scrollIntoView({ block: "nearest", behavior: "smooth" })
  const step = newStep()
  recordArrangement(before, step)
  select(made.copies)
  done([...changesSince(readLayout(), before), ...made.edits], step)
}

/** Takes elements out of the layout. */
export function remove(tree: Tree, slots: Slot[], done: Done) {
  const before = arrangement()
  const next = arrangement()
  for (const slot of slots) {
    const holder = holderOf(peersOf(tree, slot.container), slot)
    if (holder) next.set(holder.eid, (next.get(holder.eid) ?? listOf(holder)).filter((r) => !sameRef(r, refOf(slot))))
  }
  flip(tree, () => arrange(tree, next))
  const step = newStep()
  recordArrangement(before, step)
  done(changesSince(tree, before), step)
}
