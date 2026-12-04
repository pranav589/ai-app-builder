import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { buildExportFileMap, type BinaryMap } from "@/lib/app-project/zip-export"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import type { FileMap } from "@app/shared/verify/types"
import { ensureAppIdentity } from "./app-identity"
import { buildConfigureUpdatesScript, buildEasJson, patchAppJsonForPublish } from "./eas-config"
import { nativeConfigHash } from "./native-hash"

/**
 * The files a native build and an over-the-air update both push: the export with app.json patched for the stores
 * (identity, version, runtime version, update URL), eas.json, and the CI script that configures updates. The native
 * hash is taken from these same files, so a build and a later update of an unchanged app hash alike.
 */
export async function nativeExportFiles(opts: {
  projectId: string
  userId: string
  projectName: string
  previewScreens: unknown
  version: string
}): Promise<{ files: FileMap; binaries: BinaryMap; nativeHash: string }> {
  const { files: workspace } = workspaceFromDoc(readAppDoc(opts.previewScreens))
  const appJsonText = workspace["app.json"] || ""
  const identity = await ensureAppIdentity(opts.projectId, opts.userId, appJsonText)

  const { files, binaries } = await buildExportFileMap(opts.projectId, opts.projectName, workspace)
  files["app.json"] = patchAppJsonForPublish(files["app.json"] || appJsonText, identity, opts.version)
  files["eas.json"] = buildEasJson()
  files[".github/scripts/configure-updates.js"] = buildConfigureUpdatesScript()
  return { files, binaries, nativeHash: nativeConfigHash(files["package.json"] ?? "", files["app.json"]) }
}
