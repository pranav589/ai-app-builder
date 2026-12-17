// The data-layer boundary: in an app that has a hook layer (hooks/use<Name>.ts, written by app-project/data-layer.ts),
// screens and components read and write data through those hooks and never touch the storage or the network
// themselves. That is what lets connecting a backend rewrite only the hooks and leave every screen alone.
//
// Only an *added* violation blocks a file (like the line limit), so an app built before this rule keeps editing
// normally, and an app with no hook layer isn't subject to it at all.

import { importsOf } from "@app/shared/app-project/project"
import type { Diagnostic, Workspace } from "@app/shared/verify/types"
import { CLIENT_MODULES } from "../../app-backend/clients"

// seed.json is only the local stores' starting data: a screen reading it would show stale records once a backend is
// connected, and connecting would have to rewrite that screen.
const SEED = "@/data/seed.json"
const DATA_MODULES = new Set([...CLIENT_MODULES, "@tanstack/react-query", SEED])

/** Screens and components. The root layout is exempt: a connected app's compiled layout mounts the QueryClientProvider. */
export const isUiFile = (path: string) => (path.startsWith("app/") && path !== "app/_layout.tsx") || path.startsWith("components/")

const storeName = (spec: string) => spec.replace(/^@\/stores\//, "")

export type DataLayer = { stores: Map<string, string> } | null

/** The app's hook layer: which store each hook wraps. Null when no hook reads storage or the network, i.e. there is no layer. */
export function dataLayerOf(ws: Workspace): DataLayer {
  const stores = new Map<string, string>()
  let any = false
  for (const [path, code] of Object.entries(ws.files)) {
    if (!path.startsWith("hooks/")) continue
    for (const spec of importsOf(code)) {
      if (CLIENT_MODULES.includes(spec)) any = true
      if (!spec.startsWith("@/stores/")) continue
      any = true
      // useLikesStore belongs to useLikes, even when usePosts reads it too to count likes.
      const owner = `hooks/${storeName(spec).replace(/Store$/, "")}.ts`
      if (!stores.has(storeName(spec)) || path === owner) stores.set(storeName(spec), path)
    }
  }
  return any ? { stores } : null
}

const offenders = (code: string, layer: NonNullable<DataLayer>) =>
  importsOf(code).filter((spec) => DATA_MODULES.has(spec) || (spec.startsWith("@/stores/") && layer.stores.has(storeName(spec))))

export function dataBoundaryDiagnostics(file: string, code: string, layer: DataLayer, before?: string): Diagnostic[] {
  if (!layer || !isUiFile(file)) return []
  const already = before === undefined ? [] : offenders(before, layer)
  const out: Diagnostic[] = []
  for (const spec of offenders(code, layer)) {
    const i = already.indexOf(spec)
    if (i >= 0) {
      already.splice(i, 1)
      continue
    }
    const hook = layer.stores.get(storeName(spec))?.replace(/\.ts$/, "")
    out.push({
      gate: "policy",
      code: "data_layer_boundary",
      severity: "error",
      file,
      message: spec === SEED
        ? `"${SEED}" is only the starting data behind the hooks, and isn't there once a backend is connected. Read records through a hook ("@/hooks/use<Name>"); the signed-in user comes from "@/hooks/useAuth" in an app with sign-in.`
        : hook
        ? `"${spec}" is the storage behind the hook "@/${hook}". Import the hook instead and use what it returns (items, create, update, remove...); if it lacks an action you need, add it to the hook.`
        : `"${spec}" is only for the app's hooks (hooks/use<Name>.ts). Read and write data through a hook ("@/hooks/use<Name>") and add what you need to it, not here.`,
    })
  }
  return out
}
