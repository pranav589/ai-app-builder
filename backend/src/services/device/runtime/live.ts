// Which code each phone on the runtime runs, and what brings it up to date. The project's code for a platform is a
// revision, named by its content. A phone reports the revision it has whenever its socket opens, so one that missed edits
// while it was away (or loaded while an edit was on its way) still gets them, as just the modules that differ from what it
// has, or a reload when that can't be done in place.

import { createHash } from "node:crypto"

import type { PhoneMessage } from "../phones"
import type { RuntimePlatform } from "./build"
import type { ModuleMap } from "./modules"

type Revision = { modules: ModuleMap; appJson: string }

// A phone further behind than this reloads instead. Each revision holds one platform's compiled app (a few hundred KB).
const MAX_REVISIONS = 64
const revisions = new Map<string, Revision>()
const keyOf = (projectId: string, platform: RuntimePlatform, rev: string) => `${projectId}|${platform}|${rev}`

/** Keeps `modules` as a revision a phone may run, and returns its name. */
export function remember(projectId: string, platform: RuntimePlatform, modules: ModuleMap, appJson = ""): string {
  const hash = createHash("sha1").update(appJson)
  for (const file of Object.keys(modules).sort()) hash.update(`\0${file}\0${modules[file]}`)
  const rev = hash.digest("hex").slice(0, 16)
  const key = keyOf(projectId, platform, rev)
  revisions.delete(key)
  revisions.set(key, { modules, appJson })
  if (revisions.size > MAX_REVISIONS) revisions.delete(revisions.keys().next().value!)
  return rev
}

const routes = (modules: ModuleMap) =>
  Object.keys(modules)
    .filter((p) => p.startsWith("app/"))
    .sort()
    .join("\n")

/**
 * What takes a phone running revision `from` to revision `to` (both remembered); null when they are the same. A reload
 * when `from` is one this server no longer has (it restarted, or the phone is far behind), when a screen was added or
 * removed (the router reads its routes once), or when app.json changed (read only at launch).
 */
export function updateFrom(projectId: string, platform: RuntimePlatform, from: string, to: string): PhoneMessage | null {
  if (from === to) return null
  const before = revisions.get(keyOf(projectId, platform, from))
  const after = revisions.get(keyOf(projectId, platform, to))
  if (!before || !after || routes(before.modules) !== routes(after.modules) || before.appJson !== after.appJson) return { type: "reload" }
  const changed = Object.fromEntries(Object.entries(after.modules).filter(([file, code]) => before.modules[file] !== code))
  const removed = Object.keys(before.modules).filter((file) => !(file in after.modules))
  return { type: "modules", rev: to, changed, removed }
}
