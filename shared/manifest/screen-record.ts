import type { PlanScreen } from "@app/shared/agent/types"

// Which record a screen is opened with, decided once for the AI that writes the screens (routeContracts) and for the
// manifest every later edit reads, so a list that opens a screen and the screen itself agree on what its id means.

type Collection = { name: string; label?: string; fields: { name: string; type: string; to?: string }[] }

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
const singular = (w: string) =>
  w
    .toLowerCase()
    .replace(/(ies)$/, "y")
    .replace(/(ses|xes|ches|shes)$/, (m) => m.slice(0, -2))
    .replace(/s$/, "")

/** The collection a screen is about, by its id and name, else by its purpose. */
export function matchCollection<C extends Collection>(s: Pick<PlanScreen, "id" | "name" | "purpose">, collections: C[]): C | undefined {
  const own = new Set([...words(s.id), ...words(s.name)].map(singular))
  const about = new Set(words(s.purpose).map(singular))
  const matches = (c: C, set: Set<string>) => set.has(singular(c.name)) || (c.label !== undefined && set.has(singular(c.label)))
  return collections.find((c) => matches(c, own)) ?? collections.find((c) => matches(c, about))
}

export type ScreenRecord = {
  /** The collection whose record's id the screen is opened with. */
  collection: string
  /** For a screen that lists one parent's children ("comments" of a post): those children, and the field holding the parent. */
  lists?: { collection: string; field: string }
}

/**
 * A screen named after a child collection in the plural ("comments", "post-comments") lists the children of one
 * parent, so it is opened with the parent's id; read as one comment's id, every new comment would land on the wrong
 * post. A modal edits the record it is about, and any other screen shows it.
 */
export function screenRecord(s: Pick<PlanScreen, "id" | "name" | "purpose" | "presentation">, collections: Collection[]): ScreenRecord | undefined {
  const ids = words(s.id)
  const parentOf = (c: Collection) => c.fields.find((f) => f.type === "relation" && f.to)
  const children = s.presentation === "modal" ? undefined : collections.find((c) => ids.includes(c.name.toLowerCase()) && singular(c.name) !== c.name.toLowerCase() && parentOf(c))
  const parent = children && parentOf(children)
  if (children && parent) return { collection: parent.to!, lists: { collection: children.name, field: parent.name } }
  const c = matchCollection(s, collections)
  return c && { collection: c.name }
}

export const singularName = singular
