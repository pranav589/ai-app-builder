// Runs the real planner and generator on an existing draft project row, the way the eval and the template seeder need.
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import type { AgentEvent } from "@app/shared/agent/types"
import { latestPlan, loadProject, saveUserMessage } from "@/lib/agent/history"
import { runGeneration } from "@/lib/agent/generation"
import { runPlanning } from "@/lib/agent/planning"

export async function buildFromPrompt(projectId: string, prompt: string) {
  const events: AgentEvent[] = []
  const run = { projectId, emit: (e: AgentEvent) => void events.push(e) }
  await saveUserMessage(projectId, prompt)
  await runPlanning(run, projectId, { first: true })
  const plan = await latestPlan(projectId)
  if (plan) await runGeneration(run, projectId)
  const doc = readAppDoc((await loadProject(projectId)).previewScreens)
  return { plan, doc, events }
}
