// Screenshots of a built (or saved) eval app's first screens as an iPhone draws them, for judging how it looks.
// Replaying a saved run re-renders its screens against the CURRENT platform kit (withCurrentPlatform), so a kit change
// can be compared against older output without paying for a new build.
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"

import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import type { AppPlan } from "@app/shared/agent/types"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { withCurrentPlatform } from "../src/services/agent/verify-glue"
import { workspaceFromDoc } from "../src/services/verify/workspace"
import { screenshotScreens } from "../src/services/verify/visual-review"

const MAX_SHOTS = 5

/** Writes <appId>-<screenId>.png for the tab screens and the first screen; returns the file names. */
export async function shootApp(appId: string, plan: AppPlan | null, doc: AppDoc, outDir: string): Promise<string[]> {
  const manifest = ensureManifest(doc, plan)
  if (!manifest) return []
  const built = new Map(doc.screens.filter((s) => s.state === "ready" && s.path).map((s) => [s.id, s.path!]))
  const chosen = (plan?.screens ?? doc.screens.map((s) => ({ id: s.id, presentation: "tab" }))).filter((s, i) => built.has(s.id) && (s.presentation === "tab" || i === 0)).slice(0, MAX_SHOTS)
  const shots = await screenshotScreens(withCurrentPlatform(workspaceFromDoc({ ...doc, manifest })), chosen.map((s) => built.get(s.id)!), { max: MAX_SHOTS, fonts: true })
  mkdirSync(outDir, { recursive: true })
  return shots.map((png, i) => {
    const file = `${appId}-${chosen[i].id}.png`
    writeFileSync(path.join(outDir, file), Buffer.from(png, "base64"))
    return file
  })
}
