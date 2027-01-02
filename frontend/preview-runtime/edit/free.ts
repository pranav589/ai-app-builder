// Dragging an element anywhere. In the element it's in, it's offset from its
// place and its neighbors stay where they are. Dropped on another one it
// moves into that, at the spot where it was dropped: it scrolls with it, and
// a phone only passes on touches inside the element something is in.

import type { ElementEdit, SlotRef } from "@app/shared/preview/protocol"
import { around, shifted } from "./align"
import { applyEdit } from "./apply"
import { arrange, arrangement, holderOf, listOf, peersOf, refOf, sameRef, slotsIn } from "./arrange"
import { duplicateAll, readLayout } from "./copies"
import { tagOf } from "./describe"
import { flip, settle } from "./flip"
import { edgeScroll, lift } from "./ghost"
import { drawGuides, drawInto, hide, note } from "./overlay"
import { carrierOf, putAt, round, seenBox, type Carrier } from "./place"
import type { Gesture } from "./pointer"
import { changesSince, hostOf, recordArrangement, within, type Done } from "./reorder"
import { snap } from "./snap"
import { newStep } from "./steps"
import { boxOf, canHold, isShown, isSurface, scopeOf, type Box, type Container, type Tree } from "./tree"

/** How much of an element stays on the screen, to take hold of it again. */
const KEEP = 24
/** Room left under something dropped below everything else. */
const BELOW = 16

const isScreen = (c: { eid: string }) => /:Screen$/.test(c.eid)

/** The part of the screen something in `el` can show in: outside it, a scrolling list or a clipped card hides it. */
function viewOf(el: HTMLElement): Box {
  const view = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
  for (let n: HTMLElement | null = el; n && n !== document.body; n = n.parentElement) {
    if (getComputedStyle(n).overflowY === "visible") continue
    const b = boxOf([n])
    view.left = Math.max(view.left, b.left)
    view.top = Math.max(view.top, b.top)
    view.right = Math.min(view.right, b.right)
    view.bottom = Math.min(view.bottom, b.bottom)
  }
  return view
}

/** Keeps at least some of `b` inside `view`. */
function keepIn(b: Box, view: Box): Box {
  const fit = (from: number, to: number, lo: number, hi: number) => {
    const keep = Math.min(KEEP, to - from)
    return Math.max(lo + keep - to, 0) || Math.min(hi - keep - from, 0)
  }
  return shifted(b, fit(b.left, b.right, view.left, view.right), fit(b.top, b.bottom, view.top, view.bottom))
}

/** One of the things being dragged. */
type Item = { c: Carrier; start: Box; holder: Container | null; into: Container | null }

/** Drags what `carriers` are about, together. Duplicates made for the drag come with what to go back to, and their originals. */
function drag(tree: Tree, carriers: Carrier[], fromX: number, fromY: number, done: Done, copied?: { before: Map<string, SlotRef[]>; originals: Carrier[]; edits: ElementEdit[] }): Gesture {
  const before = copied?.before ?? arrangement()
  const shown = copied?.originals ?? carriers
  const firstSlot = carriers[0].slot
  const peers = firstSlot && peersOf(tree, firstSlot.container)
  const items: Item[] = carriers.map((c, i) => ({ c, start: seenBox(shown[i]), holder: (peers && c.slot && holderOf(peers, c.slot)) ?? null, into: null }))
  const start = around(items.map((i) => i.start))
  const moving = new Set(carriers.map((c) => c.node))
  const ghost = lift(shown.map((c) => c.node), false)
  // The originals stay in sight; the copies have no place until they're dropped.
  if (copied) {
    for (const c of shown) c.node.removeAttribute("data-pv-lifted")
    for (const n of moving) n.toggleAttribute("data-pv-unplaced", true)
  }
  const scroll = edgeScroll(shown[0].node)
  const homes = peers ? [...peers.values()].filter((o) => canHold(o) && ![...moving].some((n) => n.contains(hostOf(o)))) : []

  let x = fromX
  let y = fromY
  let shift = false
  let want = start
  let moved = false

  /** The innermost element under a box that `item` can be dropped on. One that only arranges others can't be told from what's around it. */
  const under = ({ holder }: Item, b: Box): Container | null => {
    if (!holder) return null
    const root = homes.find((o) => o === scopeOf(holder))
    const [cx, cy] = [(b.left + b.right) / 2, (b.top + b.bottom) / 2]
    let best: Container | null = null
    for (const o of homes) {
      const host = hostOf(o)
      const open = o === holder || o === root || !!o.within || isSurface(host)
      if (open && host.getClientRects().length && within(boxOf([host]), cx, cy) && within(viewOf(host), cx, cy) && (!best || hostOf(best).contains(host))) best = o
    }
    // The empty part of a screen under its content is the screen's too.
    if (!best && root && isScreen(root) && within(viewOf(hostOf(root).parentElement!), cx, cy)) return root
    return best
  }
  const placeOf = (item: Item) => shifted(item.start, want.left - start.left, want.top - start.top)

  const show = () => {
    let dx = x - fromX
    let dy = y - fromY
    if (shift && Math.abs(dx) > Math.abs(dy)) dy = 0
    else if (shift) dx = 0
    const wanted = shifted(start, dx, dy)
    const [first] = items
    const over = under(first, shifted(first.start, dx, dy))
    const host = over ? hostOf(over) : first.c.node.parentElement!
    const others = over ? slotsIn(peers!, over).filter(isShown).flatMap((s) => s.nodes) : ([...host.children] as HTMLElement[])
    const near = [boxOf([host]), { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, ...others.filter((n) => ![...moving].some((m) => n.contains(m)) && n.getClientRects().length).map((n) => boxOf([n]))]
    const s = snap(wanted, near)
    const [sx, sy] = [shift && !dx ? 0 : s.dx, shift && !dy ? 0 : s.dy]
    want = keepIn(shifted(wanted, sx, sy), viewOf(host))
    for (const item of items) item.into = under(item, placeOf(item))
    ghost.to(want.left - start.left, want.top - start.top)
    drawGuides(s.guides.filter((g) => (g.axis === "x" ? sx === s.dx : sy === s.dy)))
    const entered = items.find((i) => i.into && i.into !== i.holder)?.into
    if (entered) drawInto(boxOf([hostOf(entered)]))
    else hide("into")
  }
  let frame = requestAnimationFrame(function tick() {
    frame = requestAnimationFrame(tick)
    scroll(y)
    if (moved) show()
  })

  const stop = () => {
    cancelAnimationFrame(frame)
    drawGuides([])
    hide("into")
    for (const n of moving) n.removeAttribute("data-pv-unplaced")
  }
  return {
    move(nx, ny, keys) {
      x = nx
      y = ny
      shift = keys.shift
      moved = true
    },
    end() {
      if (moved) show()
      stop()
      if (!moved && !copied) return ghost.land(boxOf([...moving]))
      const step = newStep()
      const edits: ElementEdit[] = []
      const entering = items.filter((i) => i.into && i.into !== i.holder)
      // What leaves the layout goes first: the others are then measured where they'll stay.
      const put = () => {
        for (const i of items.filter((i) => copied || entering.includes(i))) edits.push(putAt(i.c, placeOf(i), true, step))
        for (const i of items.filter((i) => !copied && !entering.includes(i))) edits.push(putAt(i.c, placeOf(i), false, step))
      }
      if (entering.length) {
        const next = arrangement()
        const listed = (c: Container) => next.get(c.eid) ?? listOf(c)
        for (const { c, holder, into } of entering) {
          const ref = refOf(c.slot!)
          next.set(holder!.eid, listed(holder!).filter((r) => !sameRef(r, ref)))
          next.set(into!.eid, [...listed(into!), ref])
        }
        flip(tree, () => {
          arrange(tree, next)
          put()
        })
      } else put()
      if (entering.length || copied) recordArrangement(before, step)
      edits.unshift(...changesSince(tree, before), ...(copied?.edits ?? []))

      const onScreen = items.filter((i) => isScreen(i.into ?? i.holder ?? { eid: "" }))
      if (onScreen.length) {
        const at = (onScreen[0].into ?? onScreen[0].holder)!
        const host = boxOf([hostOf(at)])
        const bottom = Math.max(...onScreen.map((i) => placeOf(i).bottom))
        if (bottom > host.bottom) {
          const grown = { eid: at.eid, style: { minHeight: round(bottom - host.top + BELOW) } }
          applyEdit(grown, step)
          edits.push(grown)
        }
      }
      settle()
      ghost.land(boxOf([...moving]))
      const repeated = carriers.find((c) => document.querySelectorAll(`[data-eid="${CSS.escape(c.eid)}"]`).length > 1)
      if (repeated) note(`Every ${tagOf(repeated.el) === "Text" ? "text" : "item"} made from this moves with it`, repeated.el)
      done(edits, step)
    },
    cancel() {
      stop()
      if (copied) arrange(tree, before)
      ghost.land(boxOf(shown.map((c) => c.node)))
    },
  }
}

export const freeMove = (tree: Tree, els: HTMLElement[], fromX: number, fromY: number, done: Done): Gesture => drag(tree, els.map((el) => carrierOf(tree, el)), fromX, fromY, done)

/** Drags copies off elements, which stay where they are. `select` gets the copies before the drag starts. */
export function freeCopy(tree: Tree, els: HTMLElement[], fromX: number, fromY: number, select: (copies: HTMLElement[]) => void, done: Done): Gesture | null {
  const originals = els.map((el) => carrierOf(tree, el))
  if (originals.some((o) => !o.slot)) return null
  const before = arrangement()
  const made = duplicateAll(els)
  if (!made) return null
  select(made.copies)
  const now = readLayout()
  return drag(now, made.copies.map((el) => carrierOf(now, el)), fromX, fromY, done, { before, originals, edits: made.edits })
}

export function nudge(tree: Tree, el: HTMLElement, dx: number, dy: number, step: string): ElementEdit {
  const c = carrierOf(tree, el)
  return putAt(c, shifted(seenBox(c), dx, dy), false, step)
}
