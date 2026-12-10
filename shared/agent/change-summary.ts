/** What an edit changed, in the words the chat shows under its reply. */
export type ChangeSummary = {
  /** Screens by name, other files by path. */
  changed: string[]
  /** Screens the edit left alone. */
  untouched: string[]
  /** Screens that changed although the request was about others (shared components are not counted: editing one is legitimate). */
  outOfScope: string[]
  /** The version to restore to take this edit back; null when it was the first. */
  undoTo: number | null
  /** Set once the edit has been taken back. */
  undone?: boolean
}

type ScreenRef = { name: string; path?: string }

/**
 * `targeted` are the files the request was aimed at; with none given (the router couldn't tell) nothing counts as
 * out of scope. `version` is the one the edit committed.
 */
export function summarizeChange(input: { changed: string[]; screens: ScreenRef[]; targeted: string[]; version: number }): ChangeSummary {
  const byPath = new Map(input.screens.filter((s) => s.path).map((s) => [s.path!, s.name]))
  const labelOf = (path: string) => byPath.get(path) ?? path
  const changedScreens = input.changed.filter((p) => byPath.has(p))
  return {
    changed: input.changed.map(labelOf),
    untouched: input.screens.filter((s) => !s.path || !input.changed.includes(s.path)).map((s) => s.name),
    outOfScope: input.targeted.length ? changedScreens.filter((p) => !input.targeted.includes(p)).map(labelOf) : [],
    undoTo: input.version > 1 ? input.version - 1 : null,
  }
}

/** A stored message's change summary, or undefined when what was saved isn't one. */
export function parseChangeSummary(raw: unknown): ChangeSummary | undefined {
  if (!raw || typeof raw !== "object") return undefined
  const c = raw as Record<string, unknown>
  const strings = (v: unknown) => (Array.isArray(v) && v.every((x) => typeof x === "string") ? (v as string[]) : null)
  const changed = strings(c.changed)
  const untouched = strings(c.untouched)
  const outOfScope = strings(c.outOfScope)
  if (!changed || !untouched || !outOfScope) return undefined
  return { changed, untouched, outOfScope, undoTo: typeof c.undoTo === "number" ? c.undoTo : null, ...(c.undone === true ? { undone: true } : {}) }
}
