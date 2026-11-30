// What the coder model sees for a given request (Phase 7). The model's
// system prompt (VERIFIED_CODER_INSTRUCTIONS) is the stable prefix: it never
// changes between calls, so a provider that caches repeated prefixes caches
// it for free (lib/verify/coder.ts sends it once, as the Agent's own
// `instructions`, not per turn). This module decides the one thing that
// still varies per request: which files, of everything in the workspace,
// are worth spending tokens on.
//
// Ported from poc/verified-code/src/agent/context.ts selectFiles.

import { importsOf } from "@app/shared/app-project/project"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { Workspace } from "@app/shared/verify/types"

/**
 * The target files plus the local components/lib files they import, one
 * level deep (so a screen built on a shared component doesn't get rewritten
 * blind to it). Falls back to every app-owned file when `targetPaths` is
 * empty or none of them exist yet (a request that doesn't name a screen, or
 * names one that's still being planned).
 */
export function selectFiles(ws: Workspace, targetPaths: string[]): { path: string; code: string }[] {
  const everyAppFile = () =>
    Object.entries(ws.files)
      .filter(([p]) => isAppOwned(p))
      .map(([path, code]) => ({ path, code }))

  const picked = new Set<string>()
  const follow = (code: string, specs: string[]) => {
    for (const spec of importsOf(code)) {
      if (!specs.some((s) => spec.startsWith(s))) continue
      const p = spec.slice(2)
      for (const f of [p, `${p}.tsx`, `${p}.ts`]) if (ws.files[f] !== undefined) picked.add(f)
    }
  }
  for (const target of targetPaths) {
    if (ws.files[target] === undefined) continue
    picked.add(target)
    follow(ws.files[target], ["@/components/", "@/hooks/", "@/lib/", "@/stores/"])
  }
  // A hook is the one file a screen reaches its data through, so an edit to the data also needs the store behind it (one level further).
  for (const p of [...picked]) if (p.startsWith("hooks/")) follow(ws.files[p], ["@/stores/"])
  if (!picked.size) return everyAppFile()
  return [...picked].sort().map((path) => ({ path, code: ws.files[path] }))
}

/**
 * One line per store in the app: its path, exported store and state fields. An edit only gets the stores its target
 * files import, so without this a hook that should read another collection's store (or a hook importing the wrong
 * one) can't see the right one exists, and the model asks or writes a duplicate.
 */
export function describeStores(files: Record<string, string>): string {
  return Object.entries(files)
    .filter(([p]) => p.startsWith("stores/") && /\.tsx?$/.test(p))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, code]) => {
      const store = /export const (\w+)\s*=/.exec(code)?.[1] ?? "?"
      const state = /type State = \{([\s\S]*?)\n\}/.exec(code)?.[1] ?? ""
      const fields = [...state.matchAll(/^\s+(\w+)\??:/gm)].map((m) => m[1])
      return `- ${path}: ${store}${fields.length ? ` { ${fields.join(", ")} }` : ""} (import { ${store} } from "@/${path.replace(/\.tsx?$/, "")}")`
    })
    .join("\n")
}
