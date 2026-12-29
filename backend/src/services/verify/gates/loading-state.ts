// Loading state for data hooks: a screen that reads a hook's records (`items`, `item`) must also read that hook's
// `isLoading`, so the part of the screen the records fill can show a skeleton while the API call is in flight (a
// connected app's first render has no records yet, and an empty list would be mistaken for "nothing here").
//
// It blocks a file that reads no hook's loading state at all. When the file does show one, a second hook it looks a
// name up in is a brief gap in a row, not an empty screen, and that isn't worth one of a screen's three repairs.
//
// Only an *added* miss blocks a file, like the other policy rules, so an app built before it keeps editing normally.

import type { Diagnostic } from "@app/shared/verify/types"
import { isUiFile } from "./data-boundary"

// `const { items, create } = useTask()`: the destructured names and the hook. Plain (non-destructured) uses can't
// be judged, so they're left alone.
const DESTRUCTURE = /const\s*\{([^}]*)\}\s*=\s*(use[A-Z]\w*)\s*\(/g
const LOADING = /\b(isLoading|isPending|isFetching)\b/
const READS_RECORDS = /(^|,)\s*(items|item)\s*(:|,|$)/
// The account hook is not a data hook: its `user` and `isLoading` are about who is signed in.
const NOT_DATA_HOOKS = new Set(["useAuth"])

/** The hooks this file reads records from without reading their loading state. Exported for its own test coverage. */
export function missingLoadingState(code: string): string[] {
  // A hook result kept whole and read as `tasks.isLoading` is judged as fine, since the names can't be matched up.
  const readsProperty = /\.\s*(isLoading|isPending|isFetching)\b/.test(code)
  const out: string[] = []
  for (const [, names, hook] of code.matchAll(DESTRUCTURE)) {
    if (NOT_DATA_HOOKS.has(hook) || !READS_RECORDS.test(names) || LOADING.test(names) || readsProperty) continue
    out.push(hook)
  }
  return out
}

/**
 * A list screen with one hook and no `loading`: the hook's `isLoading` goes to the list, which then draws its own
 * skeleton. It was the most common reason a first attempt failed, and here there is only one right answer.
 */
export function withListLoading(code: string): string {
  const lists = [...code.matchAll(/<ListScreen\b/g)]
  if (missingLoadingState(code).length !== 1 || lists.length !== 1 || /\bisLoading\b|\bloading\s*=/.test(code)) return code
  const hook = [...code.matchAll(DESTRUCTURE)].find(([, names, name]) => !NOT_DATA_HOOKS.has(name) && READS_RECORDS.test(names))!
  const names = hook[1]
  if (!/(^|,)\s*items\s*(:|,|$)/.test(names)) return code
  const at = hook.index + hook[0].indexOf(names) + names.trimEnd().replace(/,$/, "").length
  const listAt = lists[0].index + "<ListScreen".length
  if (listAt < at) return code
  return `${code.slice(0, at)}, isLoading${code.slice(at, listAt)} loading={isLoading}${code.slice(listAt)}`
}

/** Whether the file reads some data hook's loading state. The account hook's says who is signed in, not that records are on their way. */
const showsLoading = (code: string) => [...code.matchAll(DESTRUCTURE)].some(([, names, hook]) => !NOT_DATA_HOOKS.has(hook) && LOADING.test(names))

export function loadingStateDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  if (!isUiFile(file)) return []
  const already = before === undefined ? [] : missingLoadingState(before)
  const out: Diagnostic[] = []
  const severity = showsLoading(code) ? "warning" : "error"
  for (const hook of missingLoadingState(code)) {
    const i = already.indexOf(hook)
    if (i >= 0) {
      already.splice(i, 1)
      continue
    }
    out.push({
      gate: "policy",
      code: "missing_loading_state",
      severity,
      file,
      message: `${hook}() is read here without its \`isLoading\`. Destructure it too (const { items, isLoading } = ${hook}()) and show a Skeleton (or spinner) only where those records go while it is true, so the rest of the screen renders at once.`,
    })
  }
  return out
}
