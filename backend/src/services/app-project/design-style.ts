// Turns a design.md (a preset's, or the creator's own) into the values of kit/style.ts, so an app built on a design
// looks like it (its type scale, how round its buttons and cards are) instead of every app sharing the kit's one
// look. Only the parts the file states are taken; anything else keeps the kit's value. The design is written for the
// web and in its own px, so sizes are held to what reads well on a phone.

import { DEFAULT_STYLE, STYLE_PATH, styleSource, type Control, type StyleValues, type Variant } from "./kit-style"

export { STYLE_PATH }

type Tree = { [key: string]: Tree | string }

/** The nested "key: value" front matter of a design.md (the few shapes the format uses: maps and scalars). */
export function parseFrontMatter(md: string): Tree {
  const body = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md.trim())?.[1] ?? ""
  const root: Tree = {}
  const stack: { indent: number; node: Tree }[] = [{ indent: -1, node: root }]
  for (const line of body.split(/\r?\n/)) {
    const m = /^(\s*)([\w.-]+):\s*(.*?)\s*$/.exec(line)
    if (!m || m[2].startsWith("#")) continue
    const indent = m[1].length
    while (stack.length > 1 && indent <= stack[stack.length - 1].indent) stack.pop()
    const parent = stack[stack.length - 1].node
    if (m[3] === "") {
      const child: Tree = {}
      parent[m[2]] = child
      stack.push({ indent, node: child })
    } else parent[m[2]] = m[3].replace(/^["']|["']$/g, "")
  }
  return root
}

const sub = (t: Tree | string | undefined, key: string): Tree | string | undefined => (typeof t === "object" ? t[key] : undefined)
const num = (v: Tree | string | undefined) => (typeof v === "string" && Number.isFinite(parseFloat(v)) ? parseFloat(v) : null)
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const WEIGHTS = [400, 500, 600, 700] as const

// Which of the design's styles stands for each kit variant (first one that exists), and the range a phone reads well in.
const TYPE_MAP: Record<Variant, { from: string[]; size: [number, number] }> = {
  largeTitle: { from: ["display-md", "display-lg", "headline-lg"], size: [32, 40] },
  title: { from: ["headline-lg", "display-sm", "headline-md"], size: [26, 32] },
  heading: { from: ["headline-md", "headline-sm", "display-sm"], size: [19, 24] },
  body: { from: ["body-md"], size: [15, 18] },
  callout: { from: ["body-sm"], size: [13, 16] },
  caption: { from: ["caption", "label-sm", "body-sm"], size: [11, 14] },
  label: { from: ["label-md", "label-sm", "label-uppercase-md", "label-uppercase-sm", "label-uppercase"], size: [12, 14] },
}

function typeFor(variant: Variant, design: Tree): StyleValues["type"][Variant] {
  const base = DEFAULT_STYLE.type[variant]
  const spec = TYPE_MAP[variant]
  const t = spec.from.map((n) => sub(sub(design, "typography"), n)).find((x) => typeof x === "object") as Tree | undefined
  const raw = num(t?.fontSize)
  if (!t || raw === null) return base
  const size = Math.round(clamp(raw, ...spec.size))
  const lh = typeof t.lineHeight === "string" ? parseFloat(t.lineHeight) : NaN
  // Unitless in the design (1.2) is a ratio; px is a length. A phone wants 1.15x to 1.6x.
  const ratio = Number.isFinite(lh) ? (lh < 4 ? lh : lh / raw) : base.lineHeight / base.size
  const weight = String(WEIGHTS.reduce((best, w) => (Math.abs(w - (num(t.fontWeight) ?? 400)) < Math.abs(best - (num(t.fontWeight) ?? 400)) ? w : best), 400)) as StyleValues["type"][Variant]["weight"]
  const em = typeof t.letterSpacing === "string" && t.letterSpacing.endsWith("em") ? parseFloat(t.letterSpacing) : null
  const spacing = em === null ? base.letterSpacing : Math.round(clamp(em * size, -1, 1.5) * 10) / 10
  return { size, lineHeight: Math.round(size * clamp(ratio, 1.15, 1.6)), weight, ...(spacing ? { letterSpacing: spacing } : {}) }
}

const CORNER_OF: Record<Control, string[]> = {
  button: ["button-primary"],
  card: ["card"],
  field: ["input-text"],
  chip: ["chip"],
  search: ["input-text"],
}

function radiusFor(control: Control, design: Tree): StyleValues["radius"][Control] {
  const base = DEFAULT_STYLE.radius[control]
  const component = CORNER_OF[control].map((n) => sub(sub(design, "components"), n)).find((x) => typeof x === "object") as Tree | undefined
  const ref = typeof component?.rounded === "string" ? component.rounded : undefined
  if (!ref) return base
  const named = /^\{rounded\.([\w-]+)\}$/.exec(ref)
  const px = num(named ? sub(sub(design, "rounded"), named[1]) : ref)
  if (px === null) return base
  return px >= 999 ? "pill" : Math.round(clamp(px, 0, 40))
}

/** The values the design implies; the kit's own where it says nothing. */
export function styleFromDesign(md: string | null | undefined): StyleValues {
  const design = md ? parseFrontMatter(md) : {}
  const variants = Object.keys(DEFAULT_STYLE.type) as Variant[]
  const controls = Object.keys(DEFAULT_STYLE.radius) as Control[]
  return {
    type: Object.fromEntries(variants.map((v) => [v, typeFor(v, design)])) as StyleValues["type"],
    radius: Object.fromEntries(controls.map((c) => [c, radiusFor(c, design)])) as StyleValues["radius"],
    height: DEFAULT_STYLE.height,
    toast: DEFAULT_STYLE.toast,
  }
}

/** kit/style.ts for a new app built on this design (the kit's defaults when there is none). */
export const designStyleSource = (md: string | null | undefined) => styleSource(styleFromDesign(md))
