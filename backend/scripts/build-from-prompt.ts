// Runs the real planner and generator on an existing draft project row, the way the eval and the template seeder need.
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import type { AgentEvent, AppPlan } from "@app/shared/agent/types"
import { latestPlan, loadProject, saveMessage, saveUserMessage } from "@/lib/agent/history"
import { runGeneration } from "@/lib/agent/generation"
import { runPlanning } from "@/lib/agent/planning"

/** With `given`, that plan is built as it is and no planner runs, so two builds differ only in what came after the plan. */
export async function buildFromPrompt(projectId: string, prompt: string, given?: AppPlan) {
  const events: AgentEvent[] = []
  const run = { projectId, emit: (e: AgentEvent) => void events.push(e) }
  await saveUserMessage(projectId, prompt)
  if (given) await saveMessage(projectId, { sender: "assistant", kind: "plan", text: given.summary, plan: given })
  else await runPlanning(run, projectId, { first: true })
  const plan = await latestPlan(projectId)
  if (plan) await runGeneration(run, projectId)
  const doc = readAppDoc((await loadProject(projectId)).previewScreens)
  return { plan, doc, events }
}
