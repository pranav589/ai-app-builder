
import { openedAccess } from "@app/shared/app-runtime/access"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import { openedRoles } from "@app/shared/app-runtime/roles"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { projectExports } from "@app/shared/app-project/project"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { appClientFor } from "@/lib/app-backend/clients"
import { describeExistingDataLayer } from "@/lib/app-project/data-layer"
import { coderAdapter } from "@/lib/verify/coder"
import { describeStores, selectFiles } from "@/lib/verify/context"
import { verifiedEditPrompt } from "@/lib/verify/prompts"
import { agreedApisGate } from "@/lib/verify/gates/agreed-apis"
import { runChange } from "@/lib/verify/run"
import { docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { commitSnapshot } from "@/lib/versions/store"
import { latestPlan, loadProject } from "./history"
import type { LiveRun } from "./registry"
import { emitAttempts, verifyDebugFail, withCurrentPlatform } from "./verify-glue"

export type RepairedFile = { path: string; code: string; screenId?: string }
/** `stuck` is the agent's own explanation when it couldn't make a fix that passes the checks. */
export type RepairResult = RepairedFile | { stuck: string } | null

/**
 * Fixes a file that crashed in the preview, through the same change gateway
 * as an edit: the crash message becomes the instruction, the gates
 * (parse/policy/tsc/render) decide whether the fix is safe, and the result
 * is only saved if it actually changed something.
 */
export async function repairFile(run: LiveRun, projectId: string, path: string, message: string): Promise<RepairResult> {
  const project = await loadProject(projectId)
  const doc = readAppDoc(project.previewScreens)
  const screen = doc.screens.find((s) => s.path === path && s.code)
  const code = screen?.code ?? doc.files?.[path]
  if (!code) return null
  const label = screen?.name ?? path.split("/").pop() ?? path

  const manifest = ensureManifest(doc, await latestPlan(projectId))
  if (!manifest) return null
  const ws = withCurrentPlatform(workspaceFromDoc({ ...doc, manifest }))
  const exports = projectExports(ws.files)
  const prompt = verifiedEditPrompt(`In the running app, ${path} crashed with: "${message.slice(0, 500)}". Find the cause and fix it.`, selectFiles(ws, [path]), {
    manifest,
    components: Object.entries(exports).map(([n, e]) => `${n} (${e.module})`).join(", "),
    data: doc.data ?? emptyDataModel(),
    hooks: describeExistingDataLayer(ws.files, doc.data ?? emptyDataModel()),
    stores: describeStores(ws.files),
    packages: doc.packages,
  })
  const result = await runChange(ws, prompt, coderAdapter, {
    extraGates: [agreedApisGate([])],
    debugFail: verifyDebugFail(),
    projectKey: projectId,
    onState: (state) => run.emit({ type: "run_state", state }),
  })
  emitAttempts(run, result.attempts)
  if (result.state === "needs_user") return { stuck: result.message }

  const updatedDoc = docFromWorkspace(doc, result.ws)
  // Nobody is asked during a crash repair, so it may not let more people at the app's data.
  if (appClientFor(doc.backend) && (openedAccess(doc.data?.collections ?? [], updatedDoc.data?.collections ?? []).length || openedRoles(doc.data ?? emptyDataModel(), updatedDoc.data ?? emptyDataModel()).length)) return { stuck: "Fixing this needs a change to who can use the app's data. Describe the problem in the chat and I'll ask you before changing it." }
  await commitSnapshot(projectId, updatedDoc, { author: project.userId, intent: `Repaired ${label}`, runId: run.runId })
  const newCode = updatedDoc.screens.find((s) => s.path === path)?.code ?? updatedDoc.files?.[path]
  if (newCode === undefined || newCode === code) return null
  return screen ? { path, code: newCode, screenId: screen.id } : { path, code: newCode }
}
