// Edit Mode: what's hovered and selected, and which gesture or key does what
// to it. The gestures themselves are in edit/. Each finished change goes to
// the host as a step, which keeps them for undo and saves them on Done.

import type { ElementEdit } from "@app/shared/preview/protocol"
import { handlers, moduleStore, post } from "./bridge"
import { applyEdit } from "./edit/apply"
import { forgetArrangement, holderOf, peersOf, slotsIn, tolerateMoves } from "./edit/arrange"
import { forgetCopies, readLayout, type Duplicate } from "./edit/copies"
import { describe, parentOf, targetOf } from "./edit/describe"
import { freeCopy, freeMove, nudge } from "./edit/free"
import { forgetLooks } from "./edit/live"
import { drawGuides, drawHover, drawSelection, handleAt, hideAll, note, setScale } from "./edit/overlay"
import { cancelDrag, clickEndsDrag, isDragging, pointerFromHost, trackPress } from "./edit/pointer"
import { dragCopy, duplicateBeside, remove, reorder } from "./edit/reorder"
import { handlesOf, hugContents, resize } from "./edit/resize"
import { pick, pickInside } from "./edit/pick"
import { carrierOf, isPlaced, unplace } from "./edit/place"
import { distances } from "./edit/snap"
import { dragSpace, drawSpacing, gripAt } from "./edit/spacing"
import { forgetSteps, newStep, redoStep, undoStep } from "./edit/steps"
import { isTyping, isTypingIn, stopTyping, typeIn } from "./edit/text"
import { boxOf, unitOf, type Slot, type Tree } from "./edit/tree"

const NUDGE_PAUSE_MS = 800

let inspecting = false
/** Whether a drag places things freely, or within the layout. Ctrl/Cmd does the other one. */
let free = true
let selected: HTMLElement | null = null
let hovered: HTMLElement | null = null
let label: string | undefined
let measuring = false
let pointer: { x: number; y: number } | null = null
let grip: ReturnType<typeof gripAt> = null

function select(el: HTMLElement | null, tapped: EventTarget | null = null) {
  selected?.removeAttribute("data-pv-selected")
  selected = el
  el?.setAttribute("data-pv-selected", "")
  if (el) post({ kind: "select", element: { ...describe(el, tapped instanceof Element ? tapped : null), placed: !!parentOf(el) && isPlaced(carrierOf(readLayout(), el)) } })
}

/** A finished change: the panel reads the element again, and the host gets the step. */
function done(edits: ElementEdit[], step: string) {
  if (selected) select(selected)
  post({ kind: "edit", edits, step })
}

// Drawn every frame, so the outline stays on an element that scrolls, animates or slides to a new place.
let shownRect = ""
function draw() {
  if (!inspecting) return
  requestAnimationFrame(draw)
  // The app rendered again from scratch: the same element is a new node.
  if (selected && !selected.isConnected) {
    const again = document.querySelector<HTMLElement>(`[data-eid="${CSS.escape(selected.dataset.eid ?? "")}"]`)
    if (again) select(again)
  }
  const lifted = !!selected?.closest("[data-pv-lifted]")
  drawSelection(lifted ? null : selected, isTyping() ? [] : selected ? handlesOf(selected) : [], label)
  drawSpacing(isTyping() || lifted ? null : selected, isDragging() ? null : pointer, grip)
  drawHover(isDragging() || isTyping() || hovered === selected ? null : hovered)
  if (!isDragging()) drawGuides(measuring && selected && hovered && hovered !== selected ? distances(boxOf([selected]), boxOf([hovered])) : [])
  if (!selected || isDragging()) return
  const r = selected.getBoundingClientRect()
  const rect = { x: r.left, y: r.top, width: r.width, height: r.height }
  const key = Object.values(rect).map(Math.round).join()
  if (key === shownRect) return
  shownRect = key
  post({ kind: "element-rect", eid: selected.dataset.eid ?? "", rect })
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

function press(e: PointerEvent) {
  // Preventing the press's default also keeps the keyboard where it was, such as the chat box.
  window.focus()
  const handle = handleAt(e.target)
  const space = gripAt(e.target)
  // Pressing inside the selection drags the selection; anywhere else, what's under the pointer.
  const el = handle || space || (selected && e.target instanceof Node && selected.contains(e.target)) ? selected : pick(e.target, selected, e.ctrlKey || e.metaKey)
  if (!el) return
  const at = [e.clientX, e.clientY] as const
  trackPress(e, () => {
    if (handle) return resize(el, handle, ...at, (text) => (label = text), done)
    if (space) return dragSpace(el, space, ...at, done)
    // The screen's outermost element is the screen itself: there is nowhere to move it.
    if (!parentOf(el)) return null
    if (el !== selected) select(el, e.target)
    const freely = free !== (e.ctrlKey || e.metaKey)
    if (freely && !e.altKey) return freeMove(readLayout(), el, ...at, done)
    const it = unitFor(el, e.altKey ? "duplicate" : "move")
    if (!it) return null
    const made = (copy: Duplicate) => select(copy.nodes.get(el) ?? null)
    if (e.altKey && freely) return freeCopy(it.tree, el, ...at, made, done) ?? dragCopy(it.tree, it.unit, ...at, made, done)
    if (e.altKey) return dragCopy(it.tree, it.unit, ...at, made, done)
    return reorder(it.tree, it.unit, ...at, done)
  })
}

const onEvent: Record<string, (e: MouseEvent) => void> = {
  pointerdown: (e) => press(e as PointerEvent),
  click: (e) => {
    if (clickEndsDrag() || handleAt(e.target) || gripAt(e.target)) return
    const el = pick(e.target, selected, e.ctrlKey || e.metaKey)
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
    hovered = handleAt(e.target) || grip ? null : pick(e.target, selected, e.ctrlKey || e.metaKey)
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
    else if (selected) {
      select(null)
      post({ kind: "deselect" })
    }
    return true
  }
  if (mod && key.toLowerCase() === "z") return post({ kind: shift ? "redo" : "undo" }), true
  if (mod && key.toLowerCase() === "y") return post({ kind: "redo" }), true
  if (mod && key.toLowerCase() === "d") {
    const it = selected && !isDragging() ? unitFor(selected, "duplicate") : null
    if (it) duplicateBeside(it.tree, it.unit, (copy) => select(copy.nodes.get(selected!) ?? null), done)
    return true
  }
  if (!selected || mod || isDragging()) return false
  const el = selected
  if (ARROWS[key]) {
    if (!parentOf(el)) return true
    const now = performance.now()
    // A run of presses is one step to undo.
    if (nudging.el !== el || now - nudging.at > NUDGE_PAUSE_MS) nudging.step = newStep()
    nudging = { step: nudging.step, el, at: now }
    const [dx, dy] = ARROWS[key]
    done([nudge(readLayout(), el, dx * (shift ? 10 : 1), dy * (shift ? 10 : 1), nudging.step)], nudging.step)
    return true
  }
  if (key === "Delete" || key === "Backspace") {
    const it = unitFor(el, "delete")
    if (it) {
      select(null)
      post({ kind: "deselect" })
      remove(it.tree, it.unit, done)
    }
    return true
  }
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
  if (onKey({ key: e.key, shift: e.shiftKey, mod: e.ctrlKey || e.metaKey })) e.preventDefault()
})
window.addEventListener("keyup", (e) => (measuring = e.altKey))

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
handlers.key = onKey
handlers.pointer = pointerFromHost
handlers.applyEdit = applyEdit
/** The panel reads the selection again, which may have been a duplicate that's now undone. */
function reselect() {
  if (!selected) return
  select(selected.isConnected ? selected : null)
  if (!selected) post({ kind: "deselect" })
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
