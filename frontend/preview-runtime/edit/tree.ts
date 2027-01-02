// Which source each thing on screen came from, as JSX nests it. The DOM alone
// can't say: the app's own components don't leave their eid on any node, and
// a kit component puts its children somewhere inside itself. React's fiber
// tree has both, so it's read here (and only here), top down from the root.

import * as React from "react"
import { isAppOwned } from "@app/shared/verify/ownership"
import { slotCounts } from "../modules"

/** One child position of a JSX element in the source, and the nodes it renders (several for a list, none for a false condition). */
export type Slot = {
  container: Container
  index: number
  kind: "element" | "group" | "text" | "empty"
  nodes: HTMLElement[]
  /** The DOM node `nodes` are in. */
  host: HTMLElement | null
  /** The element written there, when it is one. */
  eid?: string
}

/** One rendering of a JSX element written in the app's own files. */
export type Container = {
  eid: string
  slots: Slot[]
  /** The slot this element fills in the element around it. */
  slot: Slot | null
  /** Whether it's written directly inside that element, not produced by a loop: only then do both see the same variables. */
  fixed: boolean
  /** The element it's written in a prop of, such as the screen whose header it is. */
  within?: Container
  /** Set on one that isn't on screen itself and only names where a duplicate's children came from: the element they're duplicated in. */
  of?: Container
}

export type Tree = {
  containers: Container[]
  /** The innermost slot each DOM node was rendered for. */
  slotOf: Map<Element, Slot>
  /** Each node's children as React rendered them, whatever has been moved since. */
  kids: Map<Element, HTMLElement[]>
}

type Fiber = { tag: number; stateNode: unknown; memoizedProps: unknown; child: Fiber | null; sibling: Fiber | null }
type Props = { children?: React.ReactNode; dataSet?: { eid?: string } }

const HOST_COMPONENT = 5
export const fileOf = (eid: string) => eid.replace(/:\d+:[^:]+$/, "")

export function readTree(): Tree {
  const tree: Tree = { containers: [], slotOf: new Map(), kids: new Map() }
  const root = document.getElementById("root")
  const key = root && Object.keys(root).find((k) => k.startsWith("__reactContainer$"))
  if (!root || !key) return tree
  const top = (root as unknown as Record<string, { stateNode: { current: Fiber } }>)[key].stateNode.current
  tree.kids.set(root, [])

  // A fiber renders a slot when its props are the very object the slot's element holds.
  const rendered = new Map<object, { slot?: Slot; within?: Container; fixed: boolean }>()
  const expect = (value: React.ReactNode, slot: Slot, fixed: boolean) => {
    if (Array.isArray(value)) for (const v of value) expect(v, slot, false)
    else if (React.isValidElement<Props>(value)) {
      if (value.type !== React.Fragment) rendered.set(value.props, { slot, fixed })
      else for (const v of [value.props.children].flat()) expect(v, slot, fixed)
    }
  }

  const visit = (start: Fiber | null, slot: Slot | null, host: HTMLElement, outer: ReadonlySet<object>) => {
    for (let f = start; f; f = f.sibling) {
      const props = (typeof f.memoizedProps === "object" ? f.memoizedProps : null) as Props | null
      const own = props ? rendered.get(props) : undefined
      let inSlot = slot
      let inHost = host
      let set = outer
      if (own?.slot) {
        inSlot = own.slot
        inSlot.host ??= host
      }
      if (f.tag === HOST_COMPONENT) {
        const node = f.stateNode as HTMLElement
        tree.kids.get(host)!.push(node)
        tree.kids.set(node, [])
        if (inSlot) {
          tree.slotOf.set(node, inSlot)
          if (inSlot.host === host) inSlot.nodes.push(node)
        }
        inHost = node
      } else if (props?.dataSet && !outer.has(props.dataSet) && props.dataSet.eid && slotCounts.has(props.dataSet)) {
        // A kit component passes its dataSet on to what it renders, sometimes through other kit components: only the outermost is the element in the source.
        set = new Set(outer).add(props.dataSet)
        if (isAppOwned(fileOf(props.dataSet.eid))) {
          const count = slotCounts.get(props.dataSet)!
          const values = count === 1 ? [props.children] : count ? (props.children as React.ReactNode[]) : []
          const container: Container = { eid: props.dataSet.eid, slots: [], slot: own?.slot ?? null, fixed: !!own?.fixed, within: own?.within }
          container.slots = values.map((v, index) => {
            const s: Slot = { container, index, kind: Array.isArray(v) ? "group" : React.isValidElement(v) ? "element" : typeof v === "string" || typeof v === "number" ? "text" : "empty", nodes: [], host: null, eid: React.isValidElement<Props>(v) ? v.props.dataSet?.eid : undefined }
            expect(v, s, true)
            return s
          })
          for (const [name, v] of Object.entries(props)) if (name !== "children" && React.isValidElement<Props>(v) && !rendered.has(v.props)) rendered.set(v.props, { within: container, fixed: true })
          tree.containers.push(container)
        }
      }
      visit(f.child, inSlot, inHost, set)
    }
  }
  visit(top.child, null, root, new Set())
  return tree
}

export type Box = { left: number; top: number; right: number; bottom: number }

/** The smallest box around every node that takes up room. */
export function boxOf(nodes: Element[]): Box {
  const boxes = nodes.map((n) => n.getBoundingClientRect()).filter((r) => r.width || r.height)
  return {
    left: Math.min(...boxes.map((r) => r.left)),
    top: Math.min(...boxes.map((r) => r.top)),
    right: Math.max(...boxes.map((r) => r.right)),
    bottom: Math.max(...boxes.map((r) => r.bottom)),
  }
}
export const sameBox = (a: Box, b: Box) => Math.abs(a.left - b.left) < 1 && Math.abs(a.top - b.top) < 1 && Math.abs(a.right - b.right) < 1 && Math.abs(a.bottom - b.bottom) < 1

export const isShown = (s: Slot) => s.nodes.some((n) => n.isConnected && n.getClientRects().length > 0)

/** Whether something of an element itself shows: a fill, a border, a shadow. */
export function isSurface(el: HTMLElement): boolean {
  const cs = getComputedStyle(el)
  const clear = (color: string) => color === "transparent" || /,\s*0\)$/.test(color)
  return !clear(cs.backgroundColor) || cs.backgroundImage !== "none" || cs.boxShadow !== "none" || (["Top", "Right", "Bottom", "Left"] as const).some((s) => parseFloat(cs[`border${s}Width`]) > 0 && !clear(cs[`border${s}Color`]))
}

/** An element that only wraps one other and is exactly its size (an entrance animation, a View that offsets a button). */
const onlyWraps = (c: Container) => {
  const shown = c.slots.filter(isShown)
  return shown.length === 1 && !!shown[0].host && sameBox(boxOf([shown[0].host]), boxOf(shown[0].nodes))
}

/** What moving `el` moves: the slot it fills in the source, with any wrapper that only wraps it. Null when no source position decides where it is. */
export function unitOf(tree: Tree, el: HTMLElement): Slot | null {
  let slot = tree.slotOf.get(el) ?? null
  if (!slot || !(slot.nodes.includes(el) || sameBox(boxOf(slot.nodes), boxOf([el])))) return null
  while (slot.container.slot && onlyWraps(slot.container)) slot = slot.container.slot
  return slot
}

/** The outermost element written in the same piece of JSX: everything directly inside it can trade places. */
export function scopeOf(c: Container): Container {
  for (;;) {
    if (c.of) c = c.of
    else if (c.fixed && c.slot) c = c.slot.container
    else if (c.within) c = c.within
    else return c
  }
}

/** Whether other elements can be dropped among this one's children. */
export function canHold(c: Container): boolean {
  const shown = c.slots.filter(isShown)
  return !c.of && shown.length > 0 && !c.slots.some((s) => s.kind === "text") && shown.every((s) => s.host === shown[0].host) && !(c.slot && onlyWraps(c))
}
