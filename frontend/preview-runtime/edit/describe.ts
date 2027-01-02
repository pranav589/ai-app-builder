// Which element a tap means, and what the editor panel is told about it.
// Every element carries data-eid="file:line:Type" (added by the module
// loader), which points back at the JSX that produced it.

import { sourceEid } from "@app/shared/preview/eid"
import type { SelectedElement } from "@app/shared/preview/protocol"
import { isAppOwned } from "@app/shared/verify/ownership"
import { choicesOf, defaultChoice } from "@app/shared/preview/kit-props"
import { propOf } from "./live"
import { fileOf } from "./tree"

// The element to select for a tap: the nearest one written in the app's own
// files. Kit internals (e.g. the <RNText> inside a kit <Button>) and
// compiler-owned layouts are skipped: their eid points at shared code, so
// editing it would change every use (or fail), not the thing tapped.
const eidFile = (el: Element) => fileOf(el.getAttribute("data-eid") ?? "")
export const tagOf = (el: Element) => sourceEid(el.getAttribute("data-eid") ?? "").split(":").pop() ?? el.tagName.toLowerCase()
export function targetOf(node: EventTarget | null): HTMLElement | null {
  let el = node instanceof Element ? node.closest("[data-eid]") : null
  while (el && !isAppOwned(eidFile(el))) el = el.parentElement?.closest("[data-eid]") ?? null
  return el as HTMLElement | null
}

// The editable element around `el`: the next one up written in the app's own
// files, and not another rendering of the same source line.
export function parentOf(el: HTMLElement): HTMLElement | null {
  let p = el.parentElement?.closest("[data-eid]") ?? null
  while (p && (!isAppOwned(eidFile(p)) || p.getAttribute("data-eid") === el.getAttribute("data-eid"))) p = p.parentElement?.closest("[data-eid]") ?? null
  return p as HTMLElement | null
}

// Where the editable text sits inside the selected element, as child
// indices: [] for the element itself, or the path to a kit component's
// tapped label. Paths survive re-renders, element references don't.
let path: number[] | null = null
export const textPath = () => path

function textPathFor(el: HTMLElement, tapped: Element | null): number[] | null {
  if (el.children.length === 0) return el.textContent?.trim() ? [] : null
  // A kit component renders its text props (label, title...) itself: the
  // tapped leaf is the one to edit, matched back to the prop by its text.
  if (el.dataset.kit !== "1" || !tapped || !el.contains(tapped)) return null
  let leaf: Element | null = tapped
  while (leaf && leaf !== el && (leaf.children.length > 0 || !leaf.textContent?.trim())) leaf = leaf.parentElement
  if (!leaf || leaf === el) return null
  const at: number[] = []
  for (let n: Element = leaf; n !== el; n = n.parentElement!) at.unshift(Array.prototype.indexOf.call(n.parentElement!.children, n))
  return at
}

export function atPath(el: Element, path: number[]): Element | null {
  let n: Element | null = el
  for (const i of path) n = n?.children[i] ?? null
  return n
}

function extractImageSrc(el: HTMLElement, tapped: Element | null): string | null {
  if (tapped instanceof HTMLImageElement && (tapped.currentSrc || tapped.src)) {
    return tapped.currentSrc || tapped.src
  }
  const tappedImg = tapped?.querySelector("img")
  if (tappedImg && (tappedImg.currentSrc || tappedImg.src)) {
    return tappedImg.currentSrc || tappedImg.src
  }
  if (el instanceof HTMLImageElement && (el.currentSrc || el.src)) {
    return el.currentSrc || el.src
  }
  const elImg = el.querySelector("img")
  if (elImg && (elImg.currentSrc || elImg.src)) {
    return elImg.currentSrc || elImg.src
  }
  const cs = getComputedStyle(el)
  const bg = cs.backgroundImage || el.style.backgroundImage
  if (bg && bg !== "none") {
    const m = /url\(["']?([^"']+)["']?\)/.exec(bg)
    if (m) return m[1]
  }
  return null
}

const TEXT_STYLES = new Set(["color", "fontSize", "fontWeight", "fontStyle", "textAlign", "lineHeight", "letterSpacing", "textDecorationLine"])
/** The first words in a kit component, which its text color and size apply to; an icon's glyph only when that's all there is. */
function inkOf(el: HTMLElement): Element {
  const leaves = [...el.querySelectorAll("*")].filter((n) => !n.children.length && n.textContent?.trim())
  return leaves.find((n) => !/Ionicons/.test(getComputedStyle(n).fontFamily)) ?? leaves[0] ?? el
}

export function describe(el: HTMLElement, tapped: Element | null): Omit<SelectedElement, "placed" | "pins"> {
  const r = el.getBoundingClientRect()
  const cs = getComputedStyle(el)
  const eid = el.dataset.eid ?? ""
  path = textPathFor(el, tapped)
  const kit = el.dataset.kit === "1"
  const text = kit ? getComputedStyle((path && atPath(el, path)) ?? inkOf(el)) : cs
  return {
    eid,
    tag: tagOf(el),
    text: path ? (atPath(el, path)?.textContent ?? null) : null,
    kit,
    props: kit ? Object.fromEntries(Object.keys(choicesOf(tagOf(el))).flatMap((k) => { const v = propOf(eid, k) ?? defaultChoice(tagOf(el), k); return typeof v === "string" ? [[k, v]] : [] })) : {},
    rect: { x: r.left, y: r.top, width: r.width, height: r.height },
    styles: Object.fromEntries(READ_STYLES.map((k) => [k, ((TEXT_STYLES.has(k) ? text : cs) as unknown as Record<string, string>)[k]])),
    parent: (() => {
      const p = parentOf(el)
      return p ? tagOf(p) : null
    })(),
    imageSrc: extractImageSrc(el, tapped),
  }
}

// What the editor shows for an element: its computed style, as the app renders it now.
const READ_STYLES = [
  "color", "backgroundColor", "fontSize", "fontWeight", "fontStyle", "textAlign", "lineHeight", "letterSpacing", "textDecorationLine",
  "borderRadius", "borderTopWidth", "borderTopColor", "borderTopStyle", "opacity", "width", "height", "gap",
  "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "marginTop", "marginRight", "marginBottom", "marginLeft",
  "flexDirection", "justifyContent", "alignItems", "display", "flexWrap", "alignSelf", "flexGrow", "overflow", "boxShadow",
  "borderTopLeftRadius", "borderTopRightRadius", "borderBottomLeftRadius", "borderBottomRightRadius", "borderTopStyle",
  "rowGap", "columnGap",
]
