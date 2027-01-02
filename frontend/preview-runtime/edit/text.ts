// Double-click (or Enter) on a text types right on the screen.

import type { ElementEdit } from "@app/shared/preview/protocol"
import { moduleStore } from "../bridge"
import { applyEdit, wasTyped } from "./apply"
import { atPath, textPath } from "./describe"
import { hide, note } from "./overlay"
import { newStep } from "./steps"
import { fileOf } from "./tree"

let typing: HTMLElement | null = null
export const isTyping = () => !!typing
export const isTypingIn = (t: EventTarget | null) => !!typing && t instanceof Node && typing.contains(t)
export const stopTyping = () => typing?.blur()

/**
 * Whether the words are this element's own in the source: text that comes
 * from data isn't there to change. In the compiled code an element is a call
 * that ends its props with its line number, its children following.
 */
function isWritten(eid: string, text: string): boolean {
  const code = moduleStore.get().modules[fileOf(eid)] ?? ""
  const line = `lineNumber: ${/:(\d+):[^:]+$/.exec(eid)?.[1]}}}`
  const quoted = [JSON.stringify(text), `'${text.replace(/'/g, "\\'")}'`, `\`${text}\``]
  for (let at = code.indexOf(line); at >= 0; at = code.indexOf(line, at + 1)) {
    const props = code.slice(code.lastIndexOf("__jsx(", at), at)
    const child = code.slice(at + line.length).replace(/^\s*,\s*/, "")
    if (quoted.some((q) => child.startsWith(q) || props.includes(q))) return true
  }
  return false
}

export function typeIn(el: HTMLElement, done: (edits: ElementEdit[], step: string) => void) {
  const path = textPath()
  const leaf = path && (atPath(el, path) as HTMLElement | null)
  const eid = el.dataset.eid ?? ""
  const from = leaf?.textContent ?? ""
  if (!leaf || !from.trim()) return
  if (!wasTyped(eid, from.trim()) && !isWritten(eid, from.trim())) return note("This text comes from your app's data", el)

  typing = leaf
  hide("hover", "label")
  const { userSelect, cursor, outline } = leaf.style
  leaf.contentEditable = "plaintext-only"
  Object.assign(leaf.style, { userSelect: "text", cursor: "text", outline: "none" })
  window.focus()
  leaf.focus()
  getSelection()?.selectAllChildren(leaf)

  let cancelled = false
  const onKey = (e: KeyboardEvent) => {
    e.stopPropagation()
    if (e.key === "Escape") cancelled = true
    if (e.key === "Escape" || (e.key === "Enter" && !e.shiftKey)) {
      e.preventDefault()
      leaf.blur()
    }
  }
  const onBlur = () => {
    leaf.removeEventListener("keydown", onKey)
    leaf.removeEventListener("blur", onBlur)
    typing = null
    leaf.removeAttribute("contenteditable")
    Object.assign(leaf.style, { userSelect, cursor, outline })
    getSelection()?.removeAllRanges()
    const text = (leaf.textContent ?? "").replace(/\s+/g, " ").trim()
    if (cancelled || !text || text === from.trim()) {
      leaf.textContent = from
      return
    }
    leaf.textContent = text
    const edit = { eid, text, from }
    const step = newStep()
    applyEdit(edit, step)
    done([edit], step)
  }
  leaf.addEventListener("keydown", onKey)
  leaf.addEventListener("blur", onBlur)
}
