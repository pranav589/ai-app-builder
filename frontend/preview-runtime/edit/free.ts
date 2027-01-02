// Dragging an element anywhere. In the element it's in, it's offset from its
// place and its neighbors stay where they are. Dropped on another one it
// moves into that, at the spot where it was dropped: it scrolls with it, and
// a phone only passes on touches inside the element something is in.

import type { ElementEdit, SlotRef } from "@app/shared/preview/protocol"
import { applyEdit } from "./apply"
import { arrange, arrangement, holderOf, listOf, peersOf, refOf, sameRef, slotsIn } from "./arrange"
import { duplicate, readLayout, type Duplicate } from "./copies"
import { tagOf } from "./describe"
import { flip, settle } from "./flip"
import { edgeScroll, lift } from "./ghost"
import { drawGuides, drawInto, hide, note } from "./overlay"
import { carrierOf, putAt, round, seenBox, shifted, type Carrier } from "./place"
import type { Gesture } from "./pointer"
import { changesSince, hostOf, recordArrangement, within, type Done } from "./reorder"
import { snap } from "./snap"
import { newStep } from "./steps"
import { boxOf, canHold, isShown, isSurface, scopeOf, type Box, type Container, type Tree } from "./tree"

/** How much of an element stays on the screen, to take hold of it again. */
const KEEP = 24
/** Room left under something dropped below everything else. */
const BELOW = 16

const isScreen = (c: Container) => /:Screen$/.test(c.eid)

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

/** Drags what `c` is about. A duplicate made for the drag comes with what to go back to, and where its original is. */
function drag(tree: Tree, c: Carrier, fromX: number, fromY: number, done: Done, copied?: { before: Map<string, SlotRef[]>; original: Carrier; edits: ElementEdit[] }): Gesture {
  const peers = c.slot && peersOf(tree, c.slot.container)
  const holder = peers && holderOf(peers, c.slot!)
  const before = copied?.before ?? arrangement()
  const shown = copied?.original ?? c
  const start = seenBox(shown)
  const ghost = lift([shown.node], false)
  // The original stays in sight; the copy has no place until it's dropped.
  if (copied) {
    shown.node.removeAttribute("data-pv-lifted")
    c.node.toggleAttribute("data-pv-unplaced", true)
  }
  const scroll = edgeScroll(shown.node)
  const inside = (o: Container) => c.node.contains(hostOf(o))
  const homes = holder ? [...peers.values()].filter((o) => canHold(o) && !inside(o)) : []
  const root = holder && homes.find((o) => o === scopeOf(holder))

  let x = fromX
  let y = fromY
  let shift = false
  let want = start
  let into: Container | null = null
  let moved = false

  /** The innermost element under a point that something can be dropped on. One that only arranges others can't be told from what's around it. */
  const under = (b: Box): Container | null => {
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

  const show = () => {
    let dx = x - fromX
    let dy = y - fromY
    if (shift && Math.abs(dx) > Math.abs(dy)) dy = 0
    else if (shift) dx = 0
    const wanted = shifted(start, dx, dy)
    into = under(wanted)
    const host = into ? hostOf(into) : c.node.parentElement!
    const others = into ? slotsIn(peers!, into).filter((s) => s !== c.slot && isShown(s)).flatMap((s) => s.nodes) : ([...host.children] as HTMLElement[])
    const around = [boxOf([host]), { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }, ...others.filter((n) => n !== c.node && n.getClientRects().length).map((n) => boxOf([n]))]
    const s = snap(wanted, around)
    const [sx, sy] = [shift && !dx ? 0 : s.dx, shift && !dy ? 0 : s.dy]
    want = keepIn(shifted(wanted, sx, sy), viewOf(host))
    ghost.to(want.left - start.left, want.top - start.top)
    drawGuides(s.guides.filter((g) => (g.axis === "x" ? sx === s.dx : sy === s.dy)))
    if (into && into !== holder) drawInto(boxOf([hostOf(into)]))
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
    c.node.removeAttribute("data-pv-unplaced")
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
      if (!moved && !copied) return ghost.land(start)
      const step = newStep()
      const edits: ElementEdit[] = []
      const target = into && into !== holder ? into : null
      const put = () => edits.push(putAt(c, want, !!target || !!copied, step))
      if (target) {
        const next = arrangement()
        const ref = refOf(c.slot!)
        next.set(holder!.eid, listOf(holder!).filter((r) => !sameRef(r, ref)))
        next.set(target.eid, [...listOf(target), ref])
        flip(tree, () => {
          arrange(tree, next)
          put()
        })
      } else put()
      if (target || copied) recordArrangement(before, step)
      edits.unshift(...changesSince(tree, before), ...(copied?.edits ?? []))

      const at = into ?? holder
      if (at && isScreen(at)) {
        const host = boxOf([hostOf(at)])
        if (want.bottom > host.bottom) {
          const grown = { eid: at.eid, style: { minHeight: round(want.bottom - host.top + BELOW) } }
          applyEdit(grown, step)
          edits.push(grown)
        }
      }
      settle()
      ghost.land(boxOf([c.node]))
      if (document.querySelectorAll(`[data-eid="${CSS.escape(c.eid)}"]`).length > 1) note(`Every ${tagOf(c.el) === "Text" ? "text" : "item"} made from this moves with it`, c.el)
      done(edits, step)
    },
    cancel() {
      stop()
      if (copied) arrange(tree, before)
      ghost.land(start)
    },
  }
}

export const freeMove = (tree: Tree, el: HTMLElement, fromX: number, fromY: number, done: Done): Gesture => drag(tree, carrierOf(tree, el), fromX, fromY, done)

/** Drags a copy off an element, which stays where it is. `made` gets it before the drag starts. */
export function freeCopy(tree: Tree, el: HTMLElement, fromX: number, fromY: number, made: (copy: Duplicate) => void, done: Done): Gesture | null {
  const original = carrierOf(tree, el)
  if (!original.slot) return null
  const before = arrangement()
  const copy = duplicate(tree, original.slot, "after")
  const twin = copy?.nodes.get(el)
  if (!copy || !twin) return null
  made(copy)
  const now = readLayout()
  return drag(now, carrierOf(now, twin), fromX, fromY, done, { before, original, edits: copy.edits })
}

export function nudge(tree: Tree, el: HTMLElement, dx: number, dy: number, step: string): ElementEdit {
  const c = carrierOf(tree, el)
  return putAt(c, shifted(seenBox(c), dx, dy), false, step)
}
