// Shows an edit on screen before it's saved, in every rendering of the
// element: that's what the saved source will do too.

import type { ElementEdit } from "@app/shared/preview/protocol"
import { copyEid, sourceEid, splitEid } from "@app/shared/preview/eid"
import { atPath, textPath } from "./describe"
import { setLook, withChanges } from "./live"
import { idOf, record } from "./steps"

/** The styles that place an element, as opposed to how it looks: the ones the codemod writes on a View around a kit component. */
const PLACEMENT = new Set(["position", "left", "top", "right", "bottom", "marginInlineStart", "marginBlockStart", "zIndex", "alignSelf", "width", "flexGrow", "flexShrink", "flexBasis"])
/** What an element goes back to when one of them is taken out. */
const UNPLACED: Record<string, string> = { position: "relative", left: "auto", top: "auto", right: "auto", bottom: "auto", zIndex: "0", width: "auto", alignSelf: "auto" }

/** Where a kit component's placement is saved: a View around it on the same source line, once it has been placed before (codemod.ts placementWrapper). */
export function placedNode(el: HTMLElement): HTMLElement {
  const parent = el.parentElement
  if (el.dataset.kit !== "1" || !parent || parent.children.length !== 1) return el
  const { source, copy } = splitEid(el.dataset.eid ?? "")
  return parent.dataset.eid === copyEid(source.replace(/[^:]+$/, "View"), copy) ? parent : el
}

// react-native-web writes this one as the margin it is on screen.
const cssName = (k: string) => k === "marginBlockStart" ? "margin-top" : k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
// React Native style -> what the DOM preview needs. Theme colors arrive as
// "theme:<token>:<hex>" (the hex is what shows now); shadows are several RN
// props that react-native-web turns into one box-shadow.
const RN_ONLY = new Set(["shadowColor", "shadowOffset", "shadowOpacity", "shadowRadius", "elevation"])

function domStyle(style: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, raw] of Object.entries(style)) {
    if (RN_ONLY.has(k)) continue
    if (raw === "") {
      out[cssName(k)] = UNPLACED[k] ?? ""
      continue
    }
    const tok = /^theme:[A-Za-z]+:(#[0-9a-fA-F]{3,8})$/.exec(raw)
    out[cssName(k)] = tok ? tok[1] : raw
  }
  if (["shadowOpacity", "shadowRadius", "shadowOffset"].some((k) => k in style)) {
    const [x = "0", y = "0"] = (style.shadowOffset ?? "0,0").split(",")
    const opacity = Number(style.shadowOpacity ?? 0)
    out["box-shadow"] = opacity > 0 ? `${Number(x) || 0}px ${Number(y) || 0}px ${Number(style.shadowRadius) || 0}px rgba(0,0,0,${opacity})` : "none"
  }
  return out
}

export function sizeOf(el: HTMLElement): number {
  const r = el.getBoundingClientRect()
  return Math.max(r.width, r.height)
}

/** Words put on screen by an edit: the source doesn't have them yet. */
const typed = new Set<string>()
const typedKey = (eid: string, text: string) => `${sourceEid(eid)} ${text}`
export const wasTyped = (eid: string, text: string) => typed.has(typedKey(eid, text))

export function applyEdit(edit: ElementEdit, step: string) {
  if (edit.text !== undefined) typed.add(typedKey(edit.eid, edit.text))
  const change = (el: HTMLElement, prop: string, value: string) => {
    const before = el.style.getPropertyValue(prop)
    const go = () => el.style.setProperty(prop, value)
    record(step, `${idOf(el)}.${prop}`, () => (before ? el.style.setProperty(prop, before) : el.style.removeProperty(prop)), go)
    go()
  }
  const style = Object.entries(edit.style ?? {})
  const place = Object.fromEntries(style.filter(([k]) => PLACEMENT.has(k)))
  let look = Object.fromEntries(style.filter(([k]) => !PLACEMENT.has(k)))
  const kit = document.querySelector<HTMLElement>(`[data-eid="${CSS.escape(edit.eid)}"]`)?.dataset.kit === "1"
  if (edit.props || (kit && Object.keys(look).length)) {
    const { before, after } = withChanges(edit.eid, edit.props, look)
    record(step, `${edit.eid}.look`, () => setLook(edit.eid, before), () => setLook(edit.eid, after))
    setLook(edit.eid, after)
    look = {}
  }
  const path = textPath()
  for (const el of document.querySelectorAll<HTMLElement>(`[data-eid="${CSS.escape(edit.eid)}"]`)) {
    const leaf = edit.text !== undefined && path ? atPath(el, path) : null
    if (leaf && edit.text !== undefined) {
      const { text } = edit
      // An inline edit has already typed the new text here; `from` is what it replaced.
      const before = leaf.textContent === text ? (edit.from ?? text) : leaf.textContent
      const go = () => (leaf.textContent = text)
      record(step, `${idOf(leaf)}.text`, () => (leaf.textContent = before), go)
      go()
    }
    if (edit.imageSrc !== undefined) {
      const { imageSrc } = edit
      const img = el instanceof HTMLImageElement ? el : el.querySelector("img")
      if (img) {
        const before = img.src
        const go = () => (img.src = imageSrc)
        record(step, `${idOf(img)}.src`, () => (img.src = before), go)
        go()
      } else change(el, "background-image", `url("${imageSrc}")`)
    }
    for (const [k, v] of Object.entries(domStyle(place))) change(placedNode(el), k, v)
    for (const [k, v] of Object.entries(domStyle(look))) change(el, k, v)
  }
}
