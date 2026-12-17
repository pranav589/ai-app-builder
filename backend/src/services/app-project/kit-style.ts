// The one kit file a project owns: its look (type scale, shapes, control heights, the message after saving). Everything else in kit/ is
// platform-owned and stays locked, so a fix to the kit reaches every app, while "make the buttons pill-shaped" or
// "bigger titles" is an edit here that touches this app only. The defaults are the kit's own values, so an app that
// never edits it looks exactly as before. It is written once and never overwritten (platform-kits.ts).

export const STYLE_PATH = "kit/style.ts"

type Weight = "400" | "500" | "600" | "700"
type Radius = "sm" | "md" | "lg" | "xl" | "pill" | number
const VARIANTS = ["largeTitle", "title", "heading", "body", "callout", "caption", "label"] as const
export type Variant = (typeof VARIANTS)[number]
const CONTROLS = ["button", "card", "field", "chip", "search"] as const
export type Control = (typeof CONTROLS)[number]

/** What kit/style.ts holds (the kit's AppStyle type, in kit/tokens.ts, is the same shape). */
export type StyleValues = {
  type: Record<Variant, { size: number; lineHeight: number; weight: Weight; letterSpacing?: number }>
  radius: Record<Control, Radius>
  height: Record<"button" | "field" | "chip" | "search", number>
  toast: { position: "top" | "bottom"; variant: "card" | "pill" | "solid"; icon: boolean }
}

export const DEFAULT_STYLE: StyleValues = {
  type: {
    largeTitle: { size: 34, lineHeight: 41, weight: "700", letterSpacing: -0.6 },
    title: { size: 28, lineHeight: 34, weight: "700", letterSpacing: -0.4 },
    heading: { size: 20, lineHeight: 26, weight: "600", letterSpacing: -0.2 },
    body: { size: 17, lineHeight: 24, weight: "400" },
    callout: { size: 15, lineHeight: 21, weight: "400" },
    caption: { size: 13, lineHeight: 18, weight: "400" },
    label: { size: 13, lineHeight: 18, weight: "600" },
  },
  radius: { button: "lg", card: "lg", field: "lg", chip: "pill", search: "pill" },
  height: { button: 52, field: 52, chip: 40, search: 48 },
  toast: { position: "top", variant: "card", icon: true },
}

const lit = (v: string | number) => (typeof v === "number" ? String(v) : JSON.stringify(v))

/** The text of kit/style.ts for these values, one line per entry so a model editing it sees what to change. */
export function styleSource(v: StyleValues = DEFAULT_STYLE): string {
  const type = VARIANTS.map((n) => {
    const t = v.type[n]
    return `    ${n}: { size: ${t.size}, lineHeight: ${t.lineHeight}, weight: ${lit(t.weight)}${t.letterSpacing === undefined ? "" : `, letterSpacing: ${t.letterSpacing}`} },`
  }).join("\n")
  const radius = CONTROLS.map((c) => `${c}: ${lit(v.radius[c])}`).join(", ")
  const height = (["button", "field", "chip", "search"] as const).map((c) => `${c}: ${v.height[c]}`).join(", ")
  return `// This app's look. The kit reads every value here; change a value to restyle the whole app, keep the shape (the type
// AppStyle in "@/kit/tokens" says what each one means). One screen's look belongs in that screen, not here.
import type { AppStyle } from "./tokens"

export const STYLE: AppStyle = {
  type: {
${type}
  },
  radius: { ${radius} },
  height: { ${height} },
  toast: { position: ${lit(v.toast.position)}, variant: ${lit(v.toast.variant)}, icon: ${v.toast.icon} },
}
`
}

export const STYLE_SOURCE = styleSource()
