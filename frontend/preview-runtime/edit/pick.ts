// What a click selects, the way a design tool does it: the outer element
// first, then whatever is beside what's already selected. A double-click goes
// one level in, and Ctrl/Cmd goes straight to the innermost.

import { elementKind } from "@app/shared/preview/element-names"
import { parentOf, tagOf, targetOf } from "./describe"
import { boxOf, isSurface, sameBox } from "./tree"

const LAYOUTS = new Set(["Stack", "Row", "Stagger", "Reveal"])
/** Only there to arrange what's in it: nothing of it shows, so a click means what's inside. */
const isLayout = (el: HTMLElement) => (LAYOUTS.has(tagOf(el)) || elementKind(tagOf(el)) === "container") && !isSurface(el)

/** The elements around a node from the outside in, without the screen itself and without any that only arranges or wraps the next. */
function layersAt(node: EventTarget | null): HTMLElement[] {
  const layers: HTMLElement[] = []
  for (let el = targetOf(node); el; el = parentOf(el)) layers.unshift(el)
  const inner = layers.slice(1)
  return inner.length ? inner.filter((el, i) => !inner[i + 1] || !(isLayout(el) || sameBox(boxOf([el]), boxOf([inner[i + 1]])))) : layers
}

export function pick(node: EventTarget | null, selected: HTMLElement | null, deep: boolean): HTMLElement | null {
  const layers = layersAt(node)
  if (deep || !selected) return (deep ? layers.at(-1) : layers[0]) ?? null
  if (layers.includes(selected)) return selected
  // Beside the selection, or beside the closest thing around it that the click is also in.
  for (let around = parentOf(selected); around; around = parentOf(around)) {
    const i = layers.indexOf(around)
    if (i >= 0) return layers[i + 1] ?? around
  }
  return layers[0] ?? null
}

/** One level further in than the selection, at a node; the selection when it's the innermost. */
export function pickInside(node: EventTarget | null, selected: HTMLElement): HTMLElement {
  const layers = layersAt(node)
  return layers[layers.indexOf(selected) + 1] ?? selected
}

/** Everything a first click could select, in the order it is on the screen. */
export const outermost = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-eid]")].filter((el) => el.getClientRects().length && parentOf(el) && targetOf(el) === el && layersAt(el)[0] === el)
