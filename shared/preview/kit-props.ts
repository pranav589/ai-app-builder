// What the canvas can change on a kit component: the choices it comes with,
// which follow the app's theme, and a style of the person's own on top.

const TONES = ["default", "muted", "primary", "onPrimary", "success", "warning", "danger"] as const

type Choices = Record<string, readonly string[]>

/** The choices each component has, by prop. Named here as the kit names them (backend/src/services/app-project/kit.ts). */
const CHOICES: Record<string, Choices> = {
  Text: { variant: ["largeTitle", "title", "heading", "body", "callout", "label", "caption"], tone: TONES },
  Button: { variant: ["primary", "secondary", "ghost", "danger"] },
  Card: { variant: ["elevated", "outlined", "tinted"] },
  Glass: { radius: ["md", "lg", "xl", "pill"] },
  IconButton: { tone: TONES },
  Icon: { tone: TONES },
  Badge: { tone: TONES },
  ProgressBar: { tone: TONES },
  Stat: { size: ["sm", "lg"], tone: TONES },
  Wordmark: { size: ["md", "lg"] },
}
/** What each choice is when the component doesn't say. */
const DEFAULTS: Record<string, Record<string, string>> = {
  Text: { variant: "body", tone: "default" },
  Button: { variant: "primary" },
  Card: { variant: "elevated" },
  Glass: { radius: "lg" },
  IconButton: { tone: "primary" },
  Icon: { tone: "default" },
  Badge: { tone: "primary" },
  ProgressBar: { tone: "primary" },
  Stat: { size: "sm", tone: "default" },
  Wordmark: { size: "md" },
}
const NO_CHOICES: Choices = {}
export const choicesOf = (tag: string): Choices => CHOICES[tag] ?? NO_CHOICES
export const defaultChoice = (tag: string, prop: string): string | undefined => DEFAULTS[tag]?.[prop]

/** Components with words or an icon that a text color applies to. */
const INKED = new Set([
  "Text", "Button", "IconButton", "ListItem", "Stat", "ProgressBar", "SearchField", "TextField", "Toggle", "TimeField", "EmptyState", "Badge", "Icon", "Section",
  "Hero", "StatHero", "MediaCard", "Chip", "Avatar", "Rating", "PriceTag", "Wordmark", "ProgressRing", "TrendHero", "SegmentBar", "AnimatedNumber",
])
export const hasInk = (tag: string) => INKED.has(tag)

/** Components that take a style, the person's own values winning over the component's. */
const STYLED = new Set([
  ...INKED, "Screen", "Stack", "Row", "Card", "Glass", "Divider", "HScroll", "AvatarStack", "StickyCTA", "WeekStrip", "Bento", "Photo", "Stagger", "Reveal", "PressableScale", "Skeleton",
])
export const takesStyle = (tag: string) => STYLED.has(tag)

/** Components drawn at the number in their `size` prop. */
const SIZED = new Set(["Icon", "Ionicons", "Avatar", "ProgressRing", "Animation"])
export const hasSizeProp = (tag: string) => SIZED.has(tag)

/** Layouts and surfaces whose own children are in the box that's styled, so the space between and around them can be dragged. */
const SPACED = new Set(["Stack", "Row", "Card", "Glass"])
export const hasOwnSpacing = (tag: string) => SPACED.has(tag)

export type EditableProps = Record<string, string | number | boolean>

const VALUES = new Map<string, Set<string>>()
for (const choices of Object.values(CHOICES)) for (const [prop, values] of Object.entries(choices)) VALUES.set(prop, new Set([...(VALUES.get(prop) ?? []), ...values]))

/** The props in `v` the canvas may write into source; anything else is dropped. Undefined when none are left. */
export function editablePropsOf(v: unknown): EditableProps | undefined {
  if (!v || typeof v !== "object") return undefined
  const out: EditableProps = {}
  for (const [prop, value] of Object.entries(v)) {
    if (typeof value === "string" && VALUES.get(prop)?.has(value)) out[prop] = value
    else if (prop === "size" && typeof value === "number" && value >= 4 && value <= 1000) out.size = Math.round(value)
    else if (prop === "fullWidth" && typeof value === "boolean") out.fullWidth = value
  }
  return Object.keys(out).length ? out : undefined
}
