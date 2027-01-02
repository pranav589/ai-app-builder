// Changes to a kit component before they're saved. What a prop or a style of
// it looks like is for the component to say, so it's rendered again with them
// instead of having its nodes changed from outside.

import * as React from "react"
import { flushSync } from "react-dom"
import { splitEid } from "@app/shared/preview/eid"
import type { EditableProps } from "@app/shared/preview/kit-props"

export type Look = { props: EditableProps; style: Record<string, unknown> }
type Props = Record<string, unknown> & { dataSet?: { eid?: string } }

let looks = new Map<string, Look>()
/** The props each element was last rendered with, by eid. */
const written = new Map<string, Props>()
const listeners = new Set<() => void>()
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

const wrapped = new WeakMap<object, React.ComponentType<Props>>()
/** `type`, rendered with the unsaved changes made to the element it is. */
export function live(type: React.ComponentType<Props>): React.ComponentType<Props> {
  const known = wrapped.get(type)
  if (known) return known
  const Live = (props: Props) => {
    const eid = props.dataSet?.eid ?? ""
    const look = React.useSyncExternalStore(subscribe, () => looks.get(eid))
    written.set(eid, props)
    return React.createElement(type, look ? { ...props, ...look.props, style: [props.style, look.style] } : props)
  }
  wrapped.set(type, Live)
  return Live
}

/** A prop of an element as it is now. */
export const propOf = (eid: string, name: string) => looks.get(eid)?.props[name] ?? written.get(splitEid(eid).source)?.[name]

function put(eid: string, look: Look | undefined) {
  if (look) looks.set(eid, look)
  else looks.delete(eid)
  // Shown before anything measures it.
  flushSync(() => listeners.forEach((l) => l()))
}

const nodesOf = (el: Element) => [el, ...el.querySelectorAll("*")] as HTMLElement[]
const css = (n: HTMLElement) => new Map([...n.style].map((k) => [k, n.style.getPropertyValue(k)]))

/** React doesn't render a duplicate. What a change does to the original for a moment is done to the duplicate's nodes. */
function putOnCopy(eid: string, look: Look | undefined) {
  const { source } = splitEid(eid)
  const original = document.querySelector(`[data-eid="${CSS.escape(source)}"]`)
  const was = looks.get(eid)
  if (look) looks.set(eid, look)
  else looks.delete(eid)
  if (!original) return
  const own = looks.get(source)
  const read = () => nodesOf(original).map((n) => ({ classes: n.getAttribute("class"), css: css(n) }))
  put(source, was)
  const before = read()
  put(source, look)
  const after = read()
  put(source, own)
  for (const copy of document.querySelectorAll(`[data-eid="${CSS.escape(eid)}"]`)) {
    const nodes = nodesOf(copy)
    // With other children in it than the original has, only the element itself is the same one.
    const same = nodes.length === after.length && before.length === after.length
    after.slice(0, same ? undefined : 1).forEach((a, i) => {
      const b = before[i]
      if (a.classes !== b.classes) nodes[i].setAttribute("class", a.classes ?? "")
      for (const k of new Set([...a.css.keys(), ...b.css.keys()])) if (a.css.get(k) !== b.css.get(k)) nodes[i].style.setProperty(k, a.css.get(k) ?? "")
    })
  }
}

export const setLook = (eid: string, look: Look | undefined) => (splitEid(eid).copy ? putOnCopy(eid, look) : put(eid, look))

/** The look of an element with more changes on top, and the one it has now. */
export function withChanges(eid: string, props: EditableProps | undefined, style: Record<string, string>): { before: Look | undefined; after: Look } {
  const before = looks.get(eid)
  return { before, after: { props: { ...before?.props, ...props }, style: { ...before?.style, ...nativeStyle(style) } } }
}

/** A duplicate starts out looking like what it's a copy of. */
export function copyLook(from: string, to: string) {
  const look = looks.get(from)
  if (look) looks.set(to, look)
}

export function forgetLooks() {
  looks = new Map()
  for (const l of listeners) l()
}

/** An edit's style as React Native takes it. */
function nativeStyle(style: Record<string, string>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(style)) {
    const color = /^theme:[A-Za-z]+:(#[0-9a-fA-F]{3,8})$/.exec(v)?.[1]
    if (k === "shadowOffset") {
      const [width, height] = v.split(",").map(Number)
      out[k] = { width, height }
    } else out[k] = color ?? (k !== "fontWeight" && /^-?\d+(\.\d+)?(px)?$/.test(v) ? parseFloat(v) : v)
  }
  return out
}
