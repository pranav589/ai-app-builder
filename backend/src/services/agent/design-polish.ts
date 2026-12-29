import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { reviewDesign, screenshotScreens } from "@/lib/verify/visual-review"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import { latestPlan, loadProject } from "./history"
import type { LiveRun } from "./registry"
import { runVerifiedEdit } from "./verified-edit"
import { withCurrentPlatform } from "./verify-glue"
import { logTiming } from "../timing"
import { withUsageContext } from "../usage/context"

const MAX_CHECKED = 5
const MAX_FIXED = 3

/**
 * After a first build: looks at the screens a person meets first (the tab screens and the first one) the way an
 * iPhone draws them, and sends what a design reviewer finds wrong back through the normal edit path, once. The
 * gates only know the code is valid; this is the one step that sees hierarchy, spacing and colour. It never
 * fails the build, never costs the person (it fixes our own draft), and does nothing without a browser.
 */
export async function polishDesign(run: LiveRun, projectId: string) {
  // Off unless asked for: the fix pass is not checked against what it fixes yet, and in the 2026-12-23 eval it made two apps worse.
  if (process.env.DESIGN_POLISH !== "on") return
  const t0 = Date.now()
  const [project, plan] = await Promise.all([loadProject(projectId), latestPlan(projectId)])
  const doc = readAppDoc(project.previewScreens)
  const manifest = ensureManifest(doc, plan)
  if (!plan || !manifest) return
  const built = new Map(doc.screens.filter((s) => s.state === "ready" && s.path).map((s) => [s.id, s.path!]))
  const first = plan.screens.find((s) => built.has(s.id))
  const checked = plan.screens.filter((s) => built.has(s.id) && (s.presentation === "tab" || s === first)).slice(0, MAX_CHECKED)
  if (!checked.length) return

  run.emit({ type: "status", text: "Checking the design", since: Date.now() })
  const ws = withCurrentPlatform(workspaceFromDoc({ ...doc, manifest }))
  const shots = await screenshotScreens(ws, checked.map((s) => built.get(s.id)!), { max: MAX_CHECKED, fonts: true })
  const problems = (await withUsageContext({ projectId, step: "design-review", repair: true }, () => reviewDesign(plan.appName, checked, shots))).slice(0, MAX_FIXED)
  logTiming(projectId, "design-review", Date.now() - t0, `checked=${shots.length} flagged=${problems.length}`)
  if (!problems.length) return

  const name = (id: string) => plan.screens.find((s) => s.id === id)?.name ?? id
  const instruction = `A design review of the finished screens found visible problems. Fix only these, keep everything else exactly as it is, and use the kit's components and the theme's tokens:\n${problems.map((p) => `- ${name(p.id)}: ${p.problem}`).join("\n")}`
  await withUsageContext({ repair: true }, () => runVerifiedEdit(run, projectId, { targets: problems.map((p) => p.id), instruction }, { unattended: true }))
}
