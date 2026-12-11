
import { summarizeChange } from "@app/shared/agent/change-summary"
import { emptyDataModel } from "@app/shared/app-runtime/data-model"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { projectExports } from "@app/shared/app-project/project"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { describeExistingDataLayer, missingAuthLayer } from "@/lib/app-project/data-layer"
import { coderAdapter } from "@/lib/verify/coder"
import { describeStores, selectFiles } from "@/lib/verify/context"
import { verifiedEditPrompt } from "@/lib/verify/prompts"
import type { PendingEdit } from "@/lib/verify/router"
import { runChange } from "@/lib/verify/run"
import { docFromWorkspace, workspaceFromDoc } from "@/lib/verify/workspace"
import { commitSnapshot } from "@/lib/versions/store"
import { latestPlan, loadProject, saveMessage, setPhase } from "./history"
import { loadRecentChat, type RecentChat } from "./recent-chat"
import type { EditRequest } from "./protocol"
import type { LiveRun } from "./registry"
import { emitAttempts, verifyDebugFail, withCurrentPlatform } from "./verify-glue"
import { apiSamplesFor } from "../api-probe/sample"
import { logTiming } from "../timing"

/**
 * The edit path: builds a Workspace from the AppDoc, runs the change
 * gateway (lib/verify/run.ts) with the coder model, and on success commits
 * a snapshot. On `needs_user`, posts a plain-words message and leaves the
 * app unchanged.
 *
 * With `escalate`, a change that turns out to need a new screen (the coder
 * says so, writes a new route file, or the edit targets a screen that
 * doesn't exist) returns { needsPlan: true } without saving anything, so the
 * caller can send it through the plan instead of dropping it.
 */
export async function runVerifiedEdit(
  run: LiveRun,
  projectId: string,
  edit: EditRequest,
  opts: { escalate?: boolean; chat?: RecentChat; loaded?: { project: Awaited<ReturnType<typeof loadProject>>; plan: Awaited<ReturnType<typeof latestPlan>> } } = {}
): Promise<{ needsPlan: boolean }> {
  const t0 = Date.now()
  // The router already read these in this run; nothing writes them in between.
  const [project, plan] = opts.loaded ? [opts.loaded.project, opts.loaded.plan] : await Promise.all([loadProject(projectId), latestPlan(projectId)])
  const chat = opts.chat ?? (await loadRecentChat(projectId))
  const doc = readAppDoc(project.previewScreens)
  const ready = doc.screens.filter((s) => s.state === "ready" && s.code && s.path)
  const manifest = ensureManifest(doc, plan)
  if (!manifest) return { needsPlan: true }
  const current = withCurrentPlatform(workspaceFromDoc({ ...doc, manifest }))
  const mode = doc.backend.provider === "local" ? "local" : "connected"
  const ws = { ...current, files: { ...missingAuthLayer(current.files, doc.data ?? emptyDataModel(), mode, projectId), ...current.files } }

  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "")
  const targetPaths = new Set<string>()
  let unknownScreen = false
  for (const t of edit.targets) {
    const screen = ready.find((s) => s.id === t || norm(s.name) === norm(t) || s.path === t)
    if (screen) targetPaths.add(screen.path!)
    else if (ws.files[t.replace(/^@\//, "")]) targetPaths.add(t.replace(/^@\//, ""))
    else if (!t.includes("/") || /^app\//.test(t)) unknownScreen = true
  }
  if (opts.escalate && unknownScreen) return { needsPlan: true }
  if (!targetPaths.size && ready[0]) targetPaths.add(ready[0].path!)
  const nameOf = (path: string) => ready.find((s) => s.path === path)?.name ?? path.split("/").pop()!.replace(/\.\w+$/, "")
  const label = [...targetPaths].map(nameOf).join(", ")

  run.emit({ type: "status", text: `Editing ${label}`, since: Date.now() })
  const prompt = verifiedEditPrompt(
    edit.instruction,
    selectFiles(ws, [...targetPaths]),
    {
      manifest,
      components: Object.entries(projectExports(ws.files)).map(([n, e]) => `${n} (${e.module})`).join(", "),
      data: doc.data ?? emptyDataModel(),
      hooks: describeExistingDataLayer(ws.files, doc.data ?? emptyDataModel()),
      stores: describeStores(ws.files),
      designDoc: project.designDoc,
      history: chat.block,
      apiSamples: await apiSamplesFor(edit.instruction),
    }
  )

  logTiming(projectId, "edit-context", Date.now() - t0, `targets=${label} prompt_chars=${prompt.length}`)
  const tChange = Date.now()
  const result = await runChange(ws, prompt, coderAdapter, {
    debugFail: verifyDebugFail(),
    projectKey: projectId,
    onState: (state) => {
      run.emit({ type: "run_state", state })
      run.emit({ type: "status", text: state === "repairing" ? `Fixing ${label}` : `Editing ${label}`, since: Date.now() })
    },
  })
  emitAttempts(run, result.attempts)
  logTiming(projectId, "edit-change", Date.now() - tChange, `attempts=${result.attempts.length} state=${result.state}`)

  if (result.state === "needs_user") {
    // The person's reply is an answer to this, not a new request: the router resumes the edit from it.
    const pendingEdit: PendingEdit = { instruction: edit.instruction, targets: [...targetPaths] }
    const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text: result.message, meta: { pendingEdit } })
    run.emit({ type: "message_done", message: msg })
    await setPhase(projectId, "ready")
    run.emit({ type: "phase", phase: "ready" })
    return { needsPlan: false }
  }

  const updatedDoc = docFromWorkspace(doc, result.ws)
  // The change is already verified: show it now rather than after the (remote, multi-statement) commit.
  for (const path of result.changed) {
    const screen = updatedDoc.screens.find((s) => s.path === path)
    if (screen) run.emit({ type: "screen_done", screen })
  }
  const tCommit = Date.now()
  const { version, doc: committedDoc } = await commitSnapshot(projectId, updatedDoc, {
    author: project.userId,
    intent: result.intent || `Edit: ${edit.instruction.slice(0, 140)}`,
    runId: run.runId,
  })
  logTiming(projectId, "commit-snapshot", Date.now() - tCommit)
  // committedDoc.files (not updatedDoc.files): commitSnapshot may have pruned
  // package.json/app.json, and the client's code tab is built from this
  // stream, not a fresh read of the commit.
  if (result.changed.some((p) => !updatedDoc.screens.some((s) => s.path === p))) run.emit({ type: "files", files: committedDoc.files ?? {} })

  // The model's own one-sentence <intent> often carries something worth
  // telling the user (e.g. it built the closest version of an unsupported
  // request and said what's missing); a generic "Updated X." would bury that
  // in the Versions panel instead of surfacing it where the user is looking.
  // No target named means the router couldn't tell which screen it meant, so there is nothing to compare against.
  const change = summarizeChange({ changed: result.changed, screens: ready.map((s) => ({ name: s.name, path: s.path })), targeted: edit.targets.length ? [...targetPaths] : [], version })
  const [msg] = await Promise.all([saveMessage(projectId, { sender: "assistant", kind: "standard", text: result.intent || `Updated ${label}.`, version, meta: { change } }), setPhase(projectId, "ready")])
  run.emit({ type: "message_done", message: msg })
  run.emit({ type: "phase", phase: "ready" })
  return { needsPlan: false }
}
