import { mergeScreensIntoFiles, readAppDoc } from "@app/shared/app-runtime/app-doc"
import { importsOf } from "@app/shared/app-project/project"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import { compileManifest } from "@app/shared/manifest/compile"
import type { AppManifest } from "@app/shared/manifest/schema"
import { isAppOwned } from "@app/shared/verify/ownership"
import { platformVersions } from "../app-project/data-layer"
import { appClientFor, directClientIn } from "./clients"

/**
 * An app as someone other than its owner may have it (public page, gallery, remix, copy): a connected app carries the
 * address and key of its owner's backend, and running it would read and write the owner's real data. The copy gets
 * local data instead. Unchanged when nothing is connected.
 */
export function withoutBackend(stored: unknown, appSlug: string): unknown {
  const doc = readAppDoc(stored)
  // A disconnect whose conversion failed leaves the client behind in a doc that says "local".
  const client = appClientFor(doc.backend) ?? directClientIn(doc.files ?? {})
  if (!client) return stored
  const files = { ...doc.files }
  // Edited hooks are replaced too: they read the owner's backend.
  Object.assign(files, platformVersions(Object.keys(files), doc.data ?? emptyDataModel(), "local", appSlug))
  // Other code may still use the client (an older app's screens, a hook the AI added): it keeps one that reaches nothing.
  const used = Object.entries(mergeScreensIntoFiles(files, doc.screens)).some(([path, code]) => isAppOwned(path) && !client.paths.includes(path) && importsOf(code).some((s) => client.modules.includes(s)))
  if (used) Object.assign(files, client.files({ appSlug, config: client.nowhere }))
  else for (const path of client.paths) delete files[path]
  if (doc.manifest) Object.assign(files, compileManifest(doc.manifest as AppManifest, { files, queryClientModule: used ? client.queryClientModule : undefined }))
  return { ...doc, files, backend: { provider: "local" } }
}
