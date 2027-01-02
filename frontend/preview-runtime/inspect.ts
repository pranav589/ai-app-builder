// Edit Mode: what's hovered and selected, and which gesture or key does what
// to it. The gestures themselves are in edit/. Each finished change goes to
// the host as a step, which keeps them for undo and saves them on Done.

import type { Align, ElementEdit, Pin, Pins } from "@app/shared/preview/protocol"
import { handlers, moduleStore, post } from "./bridge"
import { applyEdit } from "./edit/apply"
import { forgetArrangement, holderOf, peersOf, slotsIn, tolerateMoves } from "./edit/arrange"
import { forgetCopies, readLayout, type Duplicate } from "./edit/copies"
import { aligned, around } from "./edit/align"
import { describe, parentOf, targetOf } from "./edit/describe"
import { freeCopy, freeMove, nudge } from "./edit/free"
import { forgetLooks } from "./edit/live"
import { marquee } from "./edit/marquee"
import { drawGuides, drawHover, drawMany, drawSelection, handleAt, hideAll, note, setScale } from "./edit/overlay"
import { cancelDrag, clickEndsDrag, isDragging, pointerFromHost, trackPress } from "./edit/pointer"
import { dragCopy, duplicateBeside, remove, reorder } from "./edit/reorder"
import { handlesOf, hugContents, resize } from "./edit/resize"
import { outermost, pick, pickInside } from "./edit/pick"
import { carrierOf, pinsOf, putAt, roomOf, seenBox, unplace } from "./edit/place"
import { chosen, findAgain, many, postMany, select, selected, selectMany, toggle } from "./edit/selection"
import { distances } from "./edit/snap"
import { dragSpace, drawSpacing, gripAt } from "./edit/spacing"
import { forgetSteps, newStep, redoStep, undoStep } from "./edit/steps"
import { isTyping, isTypingIn, stopTyping, typeIn } from "./edit/text"
import { boxOf, unitOf, type Slot, type Tree } from "./edit/tree"

const NUDGE_PAUSE_MS = 800

let inspecting = false
/** Whether a drag places things freely, or within the layout. Ctrl/Cmd does the other one. */
let free = true
let hovered: HTMLElement | null = null
let label: string | undefined
let measuring = false
let pointer: { x: number; y: number } | null = null
let grip: ReturnType<typeof gripAt> = null

/** What a click at a node selects. */
const pickAt = (node: EventTarget | null, e: { ctrlKey: boolean; metaKey: boolean }) => pick(node, selected ?? many.at(-1) ?? null, e.ctrlKey || e.metaKey)

/** A finished change: the panel reads the element again, and the host gets the step. */
function done(edits: ElementEdit[], step: string) {
  if (selected) select(selected)
  else if (many.length) postMany()
  post({ kind: "edit", edits, step })
}

// Drawn every frame, so the outline stays on an element that scrolls, animates or slides to a new place.
let shownRect = ""
function draw() {
  if (!inspecting) return
  requestAnimationFrame(draw)
  findAgain()
  const lifted = chosen().some((el) => el.closest("[data-pv-lifted], [data-pv-unplaced]"))
  drawSelection(lifted ? null : selected, isTyping() ? [] : selected ? handlesOf(selected) : [], label)
  const boxes = many.map((el) => boxOf([el]))
  const all = many.length && !lifted ? around(boxes) : null
  drawMany(boxes, all)
  drawSpacing(isTyping() || lifted ? null : selected, isDragging() ? null : pointer, grip)
  drawHover(isDragging() || isTyping() || hovered === selected ? null : hovered)
  if (!isDragging()) drawGuides(measuring && selected && hovered && hovered !== selected ? distances(boxOf([selected]), boxOf([hovered])) : [])
  if (!chosen().length || isDragging()) return
  const b = all ?? boxOf([selected!])
  const key = [b.left, b.top, b.right, b.bottom].map(Math.round).join()
  if (key === shownRect) return
  shownRect = key
  if (all) postMany()
  else post({ kind: "element-rect", eid: selected!.dataset.eid ?? "", rect: { x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top } })
}

const NOWHERE = {
  move: "The layout decides the order here. Switch to Free to move it anywhere.",
  duplicate: "The layout decides where this goes, so it can't be duplicated here.",
  delete: "This can't be deleted here. Ask in chat instead.",
}

/** What moving, duplicating or deleting `el` is about, or null (saying why) when the source doesn't say where it goes. */
function unitFor(el: HTMLElement, action: keyof typeof NOWHERE): { tree: Tree; unit: Slot } | null {
  const tree = readLayout()
  const unit = parentOf(el) && unitOf(tree, el)
  if (!unit) note(NOWHERE[action], el)
  else if (action === "move") return { tree, unit }
  // Asked of the element itself: what goes with it can be the element around the whole list.
  else if (tree.slotOf.get(el)?.kind === "group") note(`This repeats for each item in your app's data. ${action === "delete" ? "Delete the item in the app instead." : "Add an item to get another."}`, el)
  // Written as one piece with others, such as all that shows once the data has loaded: they'd silently come along.
  else if (unit.nodes.length > 1) note(`In the code this is one piece with what's beside it, so it can't be ${action}d alone. Ask in chat instead.`, el)
  else return { tree, unit }
  return null
}
/** The same for several: all of them or none. */
function unitsFor(els: HTMLElement[], action: keyof typeof NOWHERE): { tree: Tree; units: Slot[] } | null {
  const units: Slot[] = []
  for (const el of els) {
    const it = unitFor(el, action)
    if (!it) return null
    units.push(it.unit)
  }
  return { tree: readLayout(), units }
}

function press(e: PointerEvent) {
  // Preventing the press's default also keeps the keyboard where it was, such as the chat box.
  window.focus()
  const handle = handleAt(e.target)
  const space = gripAt(e.target)
  // Pressing inside the selection drags the selection; anywhere else, what's under the pointer.
  const held = chosen().find((o) => e.target instanceof Node && o.contains(e.target))
  const el = handle || space ? selected : (held ?? pickAt(e.target, e))
  if (!el) return
  const at = [e.clientX, e.clientY] as const
  trackPress(e, () => {
    if (handle) return resize(el, handle, ...at, (text) => (label = text), done)
    if (space) return dragSpace(el, space, ...at, done)
    // The screen's outermost element is the screen itself: there is nowhere to move it.
    if (!parentOf(el)) return e.pointerType === "mouse" ? marquee(...at, e.shiftKey ? chosen().filter((o) => o !== el) : [], selectMany) : null
    if (!held) select(el, e.target)
    const freely = free !== (e.ctrlKey || e.metaKey)
    if (many.length && !freely) return note("Several at once can only be moved freely. Switch to Free.", el), null
    if (freely && !e.altKey) return freeMove(readLayout(), chosen(), ...at, done)
    if (many.length) return unitsFor(many, "duplicate") && freeCopy(readLayout(), many, ...at, selectMany, done)
    const it = unitFor(el, e.altKey ? "duplicate" : "move")
    if (!it) return null
    const made = (copy: Duplicate) => select(copy.nodes.get(el) ?? null)
    if (e.altKey && freely) return freeCopy(it.tree, [el], ...at, selectMany, done) ?? dragCopy(it.tree, it.unit, ...at, made, done)
    if (e.altKey) return dragCopy(it.tree, it.unit, ...at, made, done)
    return reorder(it.tree, it.unit, ...at, done)
  })
}

const onEvent: Record<string, (e: MouseEvent) => void> = {
  pointerdown: (e) => press(e as PointerEvent),
  click: (e) => {
    if (clickEndsDrag() || handleAt(e.target) || gripAt(e.target)) return
    const el = pickAt(e.target, e)
    if (e.shiftKey && el && parentOf(el)) return toggle(el)
    select(el, e.target)
    if (!el) post({ kind: "deselect" })
  },
  dblclick: (e) => {
    const handle = handleAt(e.target)
    if (!selected || gripAt(e.target)) return
    if (!handle) {
      // Any text can be typed in straight away, however deep it is.
      const inner = pick(e.target, null, true)
      const isText = !!inner && describe(inner, e.target instanceof Element ? e.target : null).text !== null
      const el = isText ? inner : pickInside(e.target, selected)
      if (el !== selected || isText) select(el, e.target)
      if (isText) typeIn(el, done)
      return
    }
    const edit = hugContents(selected, handle)
    if (!edit) return
    const step = newStep()
    applyEdit(edit, step)
    done([edit], step)
  },
}
// Capture phase: in Edit Mode, the pointer edits instead of reaching the app.
for (const type of ["click", "dblclick", "pointerdown", "pointerup", "mousedown", "mouseup", "contextmenu"]) {
  document.addEventListener(
    type,
    (e) => {
      if (!inspecting || isTypingIn(e.target)) return
      if (type === "pointerdown") stopTyping()
      e.preventDefault()
      e.stopPropagation()
      onEvent[type]?.(e as MouseEvent)
    },
    true
  )
}
document.addEventListener(
  "pointermove",
  (e) => {
    if (!inspecting) return
    pointer = { x: e.clientX, y: e.clientY }
    grip = gripAt(e.target)
    hovered = handleAt(e.target) || grip ? null : pickAt(e.target, e)
    measuring = e.altKey
  },
  true
)
document.documentElement.addEventListener("pointerleave", () => {
  hovered = null
  pointer = null
})

type Key = { key: string; shift: boolean; mod: boolean }
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }
let nudging = { step: "", el: null as HTMLElement | null, at: 0 }

/** The element beside the selected one in the layout. */
function neighbor(el: HTMLElement, by: 1 | -1): HTMLElement | null {
  const tree = readLayout()
  const unit = unitOf(tree, el)
  const peers = unit && peersOf(tree, unit.container)
  const holder = peers && holderOf(peers, unit)
  if (!holder) return null
  const nodes = slotsIn(peers, holder).flatMap((s) => s.nodes)
  const at = nodes.findIndex((n) => n.contains(el))
  const next = nodes[(at + by + nodes.length) % nodes.length]
  return next ? (targetOf(next.hasAttribute("data-eid") ? next : next.querySelector("[data-eid]")) ?? null) : null
}

/** Runs a shortcut; false when the key isn't one. */
function onKey({ key, shift, mod }: Key): boolean {
  if (key === "Escape") {
    if (isDragging()) cancelDrag()
    else if (chosen().length) {
      select(null)
      post({ kind: "deselect" })
    }
    return true
  }
  if (mod && key.toLowerCase() === "z") return post({ kind: shift ? "redo" : "undo" }), true
  if (mod && key.toLowerCase() === "y") return post({ kind: "redo" }), true
  if (mod && key.toLowerCase() === "d") {
    if (chosen().length && !isDragging() && unitsFor(chosen(), "duplicate")) duplicateBeside(chosen(), selectMany, done)
    return true
  }
  if (mod && key.toLowerCase() === "a") return selectMany(outermost()), true
  const [el] = chosen()
  if (!el || mod || isDragging()) return false
  if (ARROWS[key]) {
    if (!parentOf(el)) return true
    const now = performance.now()
    // A run of presses is one step to undo.
    if (nudging.el !== el || now - nudging.at > NUDGE_PAUSE_MS) nudging.step = newStep()
    nudging = { step: nudging.step, el, at: now }
    const [dx, dy] = ARROWS[key]
    done(chosen().map((o) => nudge(readLayout(), o, dx * (shift ? 10 : 1), dy * (shift ? 10 : 1), nudging.step)), nudging.step)
    return true
  }
  if (key === "Delete" || key === "Backspace") {
    const it = unitsFor(chosen(), "delete")
    if (it) {
      select(null)
      post({ kind: "deselect" })
      remove(it.tree, it.units, done)
    }
    return true
  }
  if (many.length) return false
  if (key === "Enter") {
    const text = describe(el, null).text
    const next = shift ? parentOf(el) : text ? null : targetOf([...el.querySelectorAll("[data-eid]")].find((c) => targetOf(c) === c) ?? null)
    if (next) select(next)
    else if (!shift && text) typeIn(el, done)
    return true
  }
  if (key === "Tab") {
    const next = neighbor(el, shift ? -1 : 1)
    if (next) select(next)
    return true
  }
  return false
}
window.addEventListener("keydown", (e) => {
  if (!inspecting || isTyping()) return
  measuring = e.altKey
  if (e.key === "Shift" && !e.repeat) post({ kind: "shift", held: true })
  if (onKey({ key: e.key, shift: e.shiftKey, mod: e.ctrlKey || e.metaKey })) e.preventDefault()
})
window.addEventListener("keyup", (e) => {
  measuring = e.altKey
  if (inspecting && e.key === "Shift") post({ kind: "shift", held: false })
})
window.addEventListener("blur", () => inspecting && post({ kind: "shift", held: false }))

/** What lining one element up with what it's in pins it to. */
const TO_SIDE: Partial<Record<Align, Partial<Record<keyof Pins, Pin>>>> = {
  left: { x: "start" }, center: { x: "center" }, right: { x: "end" }, top: { y: "start" }, middle: { y: "center" }, bottom: { y: "end" },
}

handlers.inspect = (on, scale, anywhere) => {
  setScale(scale)
  free = anywhere
  if (on === inspecting) return
  inspecting = on
  document.documentElement.style.cursor = on ? "default" : ""
  if (on) {
    tolerateMoves()
    requestAnimationFrame(draw)
    return
  }
  stopTyping()
  cancelDrag()
  select(null)
  hovered = null
  hideAll()
}
handlers.deselect = () => select(null)
handlers.selectParent = () => {
  const p = selected && parentOf(selected)
  if (p) select(p)
}
handlers.unplace = () => {
  if (!selected) return
  const step = newStep()
  done([unplace(carrierOf(readLayout(), selected), step)], step)
}
handlers.align = (how) => {
  const carriers = chosen().filter(parentOf).map((el) => carrierOf(readLayout(), el))
  if (!carriers.length) return
  const boxes = carriers.map(seenBox)
  const [one] = carriers
  const step = newStep()
  const edits: ElementEdit[] = []
  if (carriers.length > 1) {
    aligned(boxes, how).forEach((to, i) => {
      if (Math.abs(to.left - boxes[i].left) >= 0.5 || Math.abs(to.top - boxes[i].top) >= 0.5) edits.push(putAt(carriers[i], to, false, step))
    })
  } else {
    const room = roomOf(one.node)
    const [to] = aligned(boxes, how, room)
    const pin = TO_SIDE[how]
    const fills = pin?.x ? boxes[0].right - boxes[0].left >= room.right - room.left - 1 : boxes[0].bottom - boxes[0].top >= room.bottom - room.top - 1
    // Lined up with what it's in, it stays there on a phone of another size.
    if (pin && !fills) edits.push(putAt(one, to, false, step, pinsOf(one)[pin.x ? "x" : "y"] ? pin : {}))
  }
  if (edits.length) done(edits, step)
}
handlers.pin = (axis, to) => {
  if (!selected) return
  const c = carrierOf(readLayout(), selected)
  const step = newStep()
  done([putAt(c, seenBox(c), false, step, { [axis]: to })], step)
}
handlers.key = onKey
handlers.pointer = pointerFromHost
handlers.applyEdit = applyEdit
/** The panel reads the selection again, which may have been a duplicate that's now undone. */
function reselect() {
  if (chosen().length) selectMany(chosen().filter((el) => el.isConnected && el.getClientRects().length))
}
handlers.undo = (step) => {
  undoStep(step)
  reselect()
}
handlers.redo = (step) => {
  redoStep(step)
  reselect()
}

// New code from the host is the saved source: what was shown ahead of it is in there, or was refused.
let version = 0
moduleStore.subscribe(() => {
  if (moduleStore.get().version === version) return
  version = moduleStore.get().version
  forgetSteps()
  forgetArrangement()
  forgetCopies()
  forgetLooks()
})
