// Loading state for data hooks: a screen that reads a hook's records (`items`, `item`) must also read that hook's
// `isLoading`, so the part of the screen the records fill can show a skeleton while the API call is in flight (a
// connected app's first render has no records yet, and an empty list would be mistaken for "nothing here").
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

export function loadingStateDiagnostics(file: string, code: string, before?: string): Diagnostic[] {
  if (!isUiFile(file)) return []
  const already = before === undefined ? [] : missingLoadingState(before)
  const out: Diagnostic[] = []
  for (const hook of missingLoadingState(code)) {
    const i = already.indexOf(hook)
    if (i >= 0) {
      already.splice(i, 1)
      continue
    }
    out.push({
      gate: "policy",
      code: "missing_loading_state",
      severity: "error",
      file,
      message: `${hook}() is read here without its \`isLoading\`. Destructure it too (const { items, isLoading } = ${hook}()) and show a Skeleton (or spinner) only where those records go while it is true, so the rest of the screen renders at once.`,
    })
  }
  return out
}
