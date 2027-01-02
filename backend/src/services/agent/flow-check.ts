// After a build: plays the plan's user flows on the finished app (verify/flows.ts) and repairs the features that
// don't work through the normal edit path, then says plainly in chat what still doesn't. After an edit: says when
// the edit broke a flow that worked before it. The gates prove the code is valid and every screen renders; only
// this proves "add a habit" adds the habit.

import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { describeFlow, isPlannedFlow } from "@app/shared/agent/flows"
import type { UserFlow } from "@app/shared/agent/types"
import type { Workspace } from "@app/shared/verify/types"
import { ensureManifest } from "@app/shared/manifest/migrate"
import { playableFlows, routesOf, runFlows, type FlowResult } from "@/lib/verify/flows"
import { workspaceFromDoc } from "@/lib/verify/workspace"
import { latestPlan, loadProject, saveMessage } from "./history"
import type { LiveRun } from "./registry"
import { runVerifiedEdit } from "./verified-edit"
import { withCurrentPlatform } from "./verify-glue"
import { logTiming } from "../timing"
import { nothingWaived, withUsageContext } from "../usage/context"

const MAX_REPAIR_ROUNDS = 2

/**
 * Plays the plan's flows (only those named in `only`, if given) on the project as saved. Null when there is nothing to
 * play, no browser, or no way to play it here. Only flows that prove something by themselves are played: a failure here is repaired, so one that
 * may just mean other wording (a plan from before testIDs) must never get this far.
 */
export async function playFlows(projectId: string, only?: string[]): Promise<FlowResult[] | null> {
  const t0 = Date.now()
  const [project, plan] = await Promise.all([loadProject(projectId), latestPlan(projectId)])
  const doc = readAppDoc(project.previewScreens)
  // The preview's in-memory backend can't stand in for one the app talks to directly: nothing would load or save there,
  // and every flow would look broken.
  if (doc.backend.direct) return null
  const manifest = ensureManifest(doc, plan)
  if (!manifest) return null
  const ws = withCurrentPlatform(workspaceFromDoc({ ...doc, manifest }))
  const flows = playableFlows(plan?.flows ?? [], ws.files).filter((f) => !only || only.includes(f.name))
  if (!flows.length) return null
  const results = await runFlows(ws, flows, routesOf(doc.screens))
  if (results) logTiming(projectId, "flows", Date.now() - t0, `passed=${results.filter((r) => r.ok).length}/${results.length}`)
  return results
}

const failureKey = (results: FlowResult[]) => results.map((r) => `${r.flow}\u0000${r.problem ?? ""}`).sort().join("\u0001")
const sameFailures = (a: FlowResult[], b: FlowResult[]) => a.length > 0 && failureKey(a) === failureKey(b)

function repairInstruction(failed: FlowResult[], flows: Map<string, UserFlow>): string {
  const blocks = failed.map((r) => {
    const flow = flows.get(r.flow)
    const where = r.screens?.length ? `\n  Screens it went through: ${r.screens.join(", ")} (it failed on ${r.screens.at(-1)})` : ""
    return `- ${flow ? describeFlow(flow) : r.flow}\n  ${r.problem ?? "It failed."}${where}\n  On screen at that moment: ${r.screen ?? "-"}`
  })
  return `Playing the app's user flows in the preview found ${failed.length === 1 ? "a feature that doesn't" : "features that don't"} work. The flows are fixed: change the app so every step below works exactly as written, and keep everything else as it is.
${blocks.join("\n")}
How the steps work: a control is found by its testID on the screen in front, so keep every testID. "Saves" and "saved data" mean what the app stores through its data hooks (or settings), compared with before the flow; state that is lost on navigation is not saved. An alert the app opens is agreed to. The flow fills in only the fields it names, so a form must save with just those: give the others a default or make them optional. Never change wording or labels to satisfy a flow; it doesn't read them.`
}

/** Up to MAX_REPAIR_ROUNDS edits aimed at the screens each failed flow went through, then one plain message on how it ended. */
export async function repairFlows(run: LiveRun, projectId: string, failed: FlowResult[]): Promise<void> {
  const plan = await latestPlan(projectId)
  const flows = new Map((plan?.flows ?? []).map((f) => [f.name, f]))
  const opened = (r: FlowResult) => (flows.get(r.flow)?.steps ?? []).flatMap((s) => ("open" in s ? [s.open] : []))
  let still = failed
  const works = new Set<string>()
  for (let round = 0; round < MAX_REPAIR_ROUNDS && still.length; round++) {
    const targets = [...new Set(still.flatMap((r) => (r.screens?.length ? r.screens : opened(r))))]
    if (!targets.length) break
    run.emit({ type: "status", text: `Fixing ${still.map((r) => r.flow).join(", ")}`, since: Date.now() })
    // Fixing our own draft is never billed, and a fix that changes nothing must not waive the build it follows.
    await withUsageContext({ step: "flow-repair", repair: true, waived: nothingWaived() }, () => runVerifiedEdit(run, projectId, { targets, instruction: repairInstruction(still, flows) }, { flowCheck: false, unattended: true, strong: round > 0 }))
    const again = await playFlows(projectId, still.map((r) => r.flow))
    if (!again) return
    const before = still
    still = again.filter((r) => !r.ok)
    for (const r of again) if (r.ok) works.add(r.flow)
    // A round that left every flow failing exactly as before would most likely be repeated by the next one, at the same cost.
    if (sameFailures(before, still)) break
  }
  const fixed = failed.filter((f) => works.has(f.flow)).map((f) => `"${f.flow}"`)
  // Left out of the replay (a public API didn't answer): nothing is known, so nothing is said.
  if (!still.length && !fixed.length) return
  const text = still.length
    ? `I tried the app the way a person would, and ${still.length === 1 ? "this still doesn't" : "these still don't"} work:\n${still.map((r) => `- **${r.flow}**: ${r.problem ?? "it failed"}`).join("\n")}\n${fixed.length ? `(${fixed.join(", ")} work now.) ` : ""}Tell me what should happen there and I'll fix it.`
    : `I tried the app the way a person would and fixed what didn't work: ${fixed.join(", ")} work now.`
  const msg = await saveMessage(projectId, { sender: "assistant", kind: "standard", text })
  run.emit({ type: "message_done", message: msg })
}

type Played = { ws: Workspace; routes: Record<string, string> }

/**
 * After a committed edit: flows that worked before it and fail after it, said in chat. Only the flows failing after
 * the edit are played on the app before it, so an edit that breaks nothing costs one replay. Never repaired here:
 * the person may have renamed or removed that part on purpose, and a repair would undo what they asked for.
 */
export async function reportFlowRegressions(run: LiveRun, projectId: string, flows: UserFlow[] | undefined, before: Played, after: Played): Promise<void> {
  if (!flows?.length) return
  const t0 = Date.now()
  // A flow from an older plan reads labels, but failing only after the edit it still tells that something moved or went.
  const played = [...playableFlows(flows, after.ws.files), ...flows.filter((f) => !isPlannedFlow(f))]
  if (!played.length) return
  const failing = (await runFlows(after.ws, played, after.routes))?.filter((r) => !r.ok) ?? []
  const earlier = failing.length ? await runFlows(before.ws, flows.filter((f) => failing.some((r) => r.flow === f.name)), before.routes) : []
  const broken = failing.filter((r) => earlier?.some((e) => e.flow === r.flow && e.ok))
  logTiming(projectId, "edit-flows", Date.now() - t0, `failing=${failing.length} broken_by_edit=${broken.length}`)
  if (!broken.length) return
  const msg = await saveMessage(projectId, {
    sender: "assistant",
    kind: "standard",
    text: `Heads up: after that change, ${broken.length === 1 ? "this no longer works" : "these no longer work"}:\n${broken.map((r) => `- **${r.flow}**: ${r.problem ?? "it fails"}`).join("\n")}\nSay "fix it" and I'll repair it, or tell me if that was on purpose.`,
  })
  run.emit({ type: "message_done", message: msg })
}
