// Everything Edit Mode draws over the app. Sizes are divided by how small the
// host shows the frame, so lines and handles look the same at any zoom.

import { sourceEid } from "@app/shared/preview/eid"
import { elementName } from "@app/shared/preview/element-names"
import type { Box } from "./tree"

const SELECT = "#7c3aed"
const GUIDE = "#ec4899"
export type Handle = "n" | "s" | "e" | "w" | "nw" | "ne" | "sw" | "se"

let scale = 1
export const setScale = (s: number) => {
  scale = s || 1
}
/** `n` pixels as the person sees them, in the app's own. */
export const view = (n: number) => n / scale

const layers = new Map<string, HTMLElement>()
function layer(name: string): HTMLElement {
  let el = layers.get(name)
  if (!el?.isConnected) {
    el = document.createElement("div")
    el.dataset.pv = name
    el.style.cssText = "position:fixed;left:0;top:0;pointer-events:none;box-sizing:border-box;display:none;z-index:2147483646"
    document.body.appendChild(el)
    layers.set(name, el)
  }
  return el
}
export const hide = (...names: string[]) => names.forEach((n) => (layer(n).style.display = "none"))

function show(name: string, b: Box, css: Partial<CSSStyleDeclaration>) {
  const el = layer(name)
  Object.assign(el.style, { display: "block", transform: `translate(${b.left}px, ${b.top}px)`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px` }, css)
  return el
}

/** Small text on a colored tag, at a point. */
function tag(name: string, text: string, x: number, y: number, color: string, anchor: string) {
  const el = layer(name)
  if (el.textContent !== text) el.textContent = text
  Object.assign(el.style, {
    display: "block",
    font: `600 ${view(11)}px/${view(18)}px -apple-system,system-ui,sans-serif`,
    padding: `0 ${view(6)}px`,
    borderRadius: `${view(5)}px`,
    background: color,
    color: "#fff",
    whiteSpace: "nowrap",
    transform: `translate(${x}px, ${y}px) ${anchor}`,
  })
}

export const nameOf = (el: Element) => elementName(sourceEid(el.getAttribute("data-eid") ?? "").split(":").pop() ?? "")

export function drawHover(el: Element | null) {
  if (!el?.isConnected) return hide("hover")
  show("hover", el.getBoundingClientRect(), { boxShadow: `inset 0 0 0 ${view(1.5)}px ${SELECT}`, borderRadius: `${view(3)}px`, opacity: ".75" })
}

const CURSORS: Record<Handle, string> = { n: "ns", s: "ns", e: "ew", w: "ew", nw: "nwse", se: "nwse", ne: "nesw", sw: "nesw" }

/** Under the selection like a design tool's size tag, or above it when it would leave the screen. */
function labelUnder(b: Box, text: string) {
  const below = b.bottom + view(26) < window.innerHeight
  const x = Math.min(window.innerWidth - view(50), Math.max(view(50), (b.left + b.right) / 2))
  tag("label", text, x, below ? b.bottom + view(7) : Math.max(0, b.top - view(25)), SELECT, "translateX(-50%)")
}

/** The selection's outline, its name (or what a gesture is doing to it) and the handles it can be resized by. */
export function drawSelection(el: Element | null, handles: Handle[], label?: string) {
  if (!el?.isConnected || !el.getClientRects().length) return hide("select", "label")
  const b = el.getBoundingClientRect()
  const box = show("select", b, { boxShadow: `0 0 0 ${view(1.5)}px ${SELECT}`, borderRadius: `${view(2)}px` })
  labelUnder(b, label ?? `${nameOf(el)}  ${Math.round(b.width)} × ${Math.round(b.height)}`)

  const wanted = handles.join()
  if (box.dataset.handles !== wanted) {
    box.dataset.handles = wanted
    box.replaceChildren(...handles.map((h) => Object.assign(document.createElement("div"), { className: "pv-handle" })))
    handles.forEach((h, i) => ((box.children[i] as HTMLElement).dataset.handle = h))
  }
  box.style.setProperty("--pv-reach", `${-view(5)}px`)
  // Side handles of something small would leave nowhere to grab it.
  const roomy = { x: b.width > view(36), y: b.height > view(36) }
  handles.forEach((h, i) => {
    const corner = h.length === 2
    const flat = h === "n" || h === "s"
    const size = corner ? [9, 9] : flat ? [22, 5] : [5, 22]
    const shown = corner || (flat ? roomy.x : roomy.y || !handles.includes("se"))
    Object.assign((box.children[i] as HTMLElement).style, {
      display: shown ? "block" : "none",
      position: "absolute",
      left: h.includes("w") ? "0" : h.includes("e") ? "100%" : "50%",
      top: h.includes("n") ? "0" : h.includes("s") ? "100%" : "50%",
      width: `${view(size[0])}px`,
      height: `${view(size[1])}px`,
      transform: "translate(-50%, -50%)",
      background: "#fff",
      boxShadow: `0 0 0 ${view(1.5)}px ${SELECT}, 0 ${view(1)}px ${view(3)}px rgba(0,0,0,.25)`,
      borderRadius: `${view(corner ? 2 : 3)}px`,
      cursor: `${CURSORS[h]}-resize`,
      pointerEvents: "auto",
      touchAction: "none",
    })
  })
}

/** The outline of several selected elements, each one and around them all. */
export function drawMany(boxes: Box[], around: Box | null) {
  if (!around) return hide("many")
  const all = show("many", around, { boxShadow: `0 0 0 ${view(1.5)}px ${SELECT}`, borderRadius: `${view(2)}px` })
  while (all.children.length > boxes.length) all.lastElementChild!.remove()
  while (all.children.length < boxes.length) all.append(document.createElement("div"))
  boxes.forEach((b, i) =>
    Object.assign((all.children[i] as HTMLElement).style, {
      position: "absolute", left: `${b.left - around.left}px`, top: `${b.top - around.top}px`, width: `${b.right - b.left}px`, height: `${b.bottom - b.top}px`,
      boxShadow: `inset 0 0 0 ${view(1)}px ${SELECT}`, opacity: ".7",
    })
  )
  labelUnder(around, `${boxes.length} selected  ${Math.round(around.right - around.left)} × ${Math.round(around.bottom - around.top)}`)
}

/** The area being dragged open to select what's in it. */
export const drawMarquee = (b: Box) => show("marquee", b, { background: "rgba(124,58,237,.10)", boxShadow: `inset 0 0 0 ${view(1)}px ${SELECT}` })

export const handleAt = (t: EventTarget | null): Handle | null => (t instanceof HTMLElement ? ((t.dataset.handle as Handle | undefined) ?? null) : null)

/** A space that can be dragged: the area it takes up, and where its grip is. Spaces with the same name are one value. */
export type SpaceMark = { what: string; region: Box; x: number; y: number; axis: "x" | "y" }

let drawnSpaces = ""
/** The grips of an element's spaces, with the area of those named in `lit` filled in and their value beside the first. */
export function drawSpaces(marks: SpaceMark[], lit: string[], value?: string) {
  // Called every frame: nothing to do unless something moved.
  const key = JSON.stringify([marks, lit, value, scale])
  if (key === drawnSpaces) return
  drawnSpaces = key
  if (!marks.length) return hide("spaces", "space-label")
  const all = show("spaces", { left: 0, top: 0, right: 0, bottom: 0 }, {})
  all.style.setProperty("--pv-reach", `${-view(5)}px`)
  while (all.children.length > marks.length) all.lastElementChild!.remove()
  while (all.children.length < marks.length) {
    const area = document.createElement("div")
    area.append(Object.assign(document.createElement("div"), { className: "pv-handle" }))
    all.append(area)
  }
  marks.forEach((m, i) => {
    const area = all.children[i] as HTMLElement
    const grip = area.firstElementChild as HTMLElement
    const on = lit.includes(m.what)
    const { left, top, right, bottom } = m.region
    const fill = `repeating-linear-gradient(-45deg, rgba(236,72,153,.45) 0 ${view(1)}px, transparent ${view(1)}px ${view(5)}px), rgba(236,72,153,.12)`
    Object.assign(area.style, { position: "absolute", left: `${left}px`, top: `${top}px`, width: `${Math.max(0, right - left)}px`, height: `${Math.max(0, bottom - top)}px`, background: on ? fill : "none" })
    grip.dataset.space = m.what
    const [w, h] = m.axis === "y" ? [18, 3] : [3, 18]
    Object.assign(grip.style, {
      position: "absolute",
      left: `${m.x - left}px`,
      top: `${m.y - top}px`,
      width: `${view(w)}px`,
      height: `${view(h)}px`,
      transform: "translate(-50%, -50%)",
      background: GUIDE,
      boxShadow: `0 0 0 ${view(1)}px #fff`,
      borderRadius: `${view(2)}px`,
      cursor: m.axis === "y" ? "ns-resize" : "ew-resize",
      pointerEvents: "auto",
      touchAction: "none",
    })
  })
  const first = value === undefined ? undefined : marks.find((m) => m.what === lit[0])
  if (!first) return hide("space-label")
  const beside = first.axis === "y"
  tag("space-label", value!, first.x + (beside ? view(16) : 0), first.y - (beside ? 0 : view(16)), GUIDE, beside ? "translate(0, -50%)" : "translate(-50%, -100%)")
}

/** Where a dragged element will land. */
export const drawLanding = (b: Box) => show("landing", b, { background: "rgba(124,58,237,.10)", boxShadow: `inset 0 0 0 ${view(1.5)}px rgba(124,58,237,.55)`, borderRadius: `${view(8)}px`, transition: "none" })
/** The element a drag is dropping into. */
export const drawInto = (b: Box) => show("into", b, { boxShadow: `inset 0 0 0 ${view(1.5)}px ${SELECT}`, borderRadius: `${view(8)}px` })

/** Pink alignment lines; each is an axis, a position on it and how far it runs. */
export type Guide = { axis: "x" | "y"; at: number; from: number; to: number; text?: string }
export function drawGuides(guides: Guide[]) {
  for (let i = 0; i < 4; i++) {
    const g = guides[i]
    if (!g) {
      hide(`guide${i}`, `guide-text${i}`)
      continue
    }
    const w = view(1)
    const b = g.axis === "x" ? { left: g.at, right: g.at + w, top: g.from, bottom: g.to } : { left: g.from, right: g.to, top: g.at, bottom: g.at + w }
    show(`guide${i}`, b, { background: GUIDE })
    if (g.text) tag(`guide-text${i}`, g.text, (b.left + b.right) / 2, (b.top + b.bottom) / 2, GUIDE, "translate(-50%, -50%)")
    else hide(`guide-text${i}`)
  }
}

let noteTimer = 0
/** A short explanation next to an element, for something that can't be done to it. */
export function note(text: string, el: Element) {
  const b = el.getBoundingClientRect()
  tag("note", text, window.innerWidth / 2, Math.max(view(8), b.top - view(28)), "#18181b", "translateX(-50%)")
  clearTimeout(noteTimer)
  noteTimer = window.setTimeout(() => hide("note"), 2400)
}

export const hideAll = () => {
  drawnSpaces = ""
  for (const name of layers.keys()) hide(name)
}
