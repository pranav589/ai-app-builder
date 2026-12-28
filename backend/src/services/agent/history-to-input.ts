import { assistant, system, user, type AgentInputItem } from "@openai/agents"

import { messages, type Project } from "@/db"
import { designDocBlock } from "@app/shared/agent/default-design"
import { describeElement, parseElementRef } from "@app/shared/agent/element-context"
import type { AppPlan, BuildProgress, GeneratedScreen } from "@app/shared/agent/types"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"

type DbMessage = typeof messages.$inferSelect

export function historyToInput(
  project: Project,
  history: DbMessage[],
  screens: GeneratedScreen[],
  components: string[] = [],
  /**
   * The current plan, verbatim. Chat history is sliced to the most recent
   * messages (see runPlanning), so on an active project the message that
   * originally carried this <plan> can scroll out of that window. Without
   * it the planner has to improvise wording for every existing screen when
   * asked to add just one, which breaks the exact-text match that lets an
   * addition build without another approval and keeps unrelated screens
   * from being rebuilt.
   */
  plan: AppPlan | null = null
): AgentInputItem[] {
  const names = new Map(screens.map((s) => [s.id, s.name]))
  const assets = project.assets ?? []
  const context = [
    `Project: "${project.name}".`,
    assets.length
      ? `Files the creator attached to the first message (names only): ${assets.map((a) => `${a.name} (${a.type})`).join(", ")}.`
      : "No files were attached.",
    screens.length
      ? `Screens already built on the canvas (id: name): ${screens.filter((s) => s.state === "ready").map((s) => `${s.id}: ${s.name}`).join(", ") || "none yet"}. Changes to these screens are edits (call request_edit); adding, removing or renaming screens is a plan change (call propose_plan with the full plan).`
      : "No screens have been designed yet.",
    components.length ? `Shared component files: ${components.join(", ")}.` : "",
    readAppDoc(project.previewScreens).backend.provider === "local" ? "Backend: none connected yet." : "Backend: connected.",
    // The planner already has its own design guidance; only a creator's design.md changes what it should plan.
    project.designDoc?.trim() ? `${designDocBlock(project.designDoc)}\nBase the plan's "design" (style, typography, palette, imagery, corner radius) on this document instead of inventing a direction.` : "",
    plan
      ? `The current plan, exactly as last approved (reproduce every field for every unchanged screen character-for-character; only add, remove or edit what the person actually asked to change):\n${JSON.stringify(plan)}`
      : "",
  ]
    .filter(Boolean)
    .join("\n")

  const items: AgentInputItem[] = [system(context)]
  for (const m of history) {
    if (m.sender === "user") {
      const screenId = (m.pipelineData as { screenId?: string } | null)?.screenId
      const about = screenId && names.get(screenId) ? `[About the "${names.get(screenId)}" screen] ` : ""
      const el = parseElementRef((m.pipelineData as { element?: unknown } | null)?.element)
      items.push(user(`${el ? `${describeElement(el)}\n` : ""}${about}${m.text}`))
    } else if (m.type === "plan" && m.plan) {
      // Only a note that the plan went through propose_plan, never the plan itself: past turns showing it inline (first
      // as a <plan> tag, later as "Proposed plan: {json}") were imitated, so the model wrote the next plan as prose that
      // hit its text limit mid-JSON instead of calling the tool. The latest plan is in the system context in full.
      const names = (m.plan as AppPlan).screens?.map((s) => s.name).join(", ")
      items.push(assistant(`${m.text}\n\n(Sent with the propose_plan tool${names ? `; screens: ${names}` : ""}.)`))
    } else if (m.type === "build") {
      const b = m.pipelineData as BuildProgress | null
      items.push(assistant(`(Designed screens: ${b?.screens.map((s) => `${s.name} [${s.state}]`).join(", ") ?? "none"})`))
    } else {
      items.push(assistant(m.text))
    }
  }
  return items
}
