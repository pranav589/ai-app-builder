import { and, eq, isNull } from "drizzle-orm"

import { db, projects } from "@/db"
import { getAgents, runWithTools } from "./agents"
import { designPickPrompt } from "./prompts"
import { toolCallsToDesignPreset } from "./tools"
import { withUsageContext } from "../usage/context"
import { traceTurn } from "../tracing/context"

/**
 * The design preset that best fits an app prompt, or null (the built-in
 * default design) when the call fails or names nothing: a project must still
 * be created if this fast call has a bad moment.
 */
export async function pickDesignPreset(prompt: string, projectId: string) {
  try {
    return await traceTurn(projectId, { name: "design pick", input: prompt }, async (turn) => {
      const { toolCalls } = await withUsageContext({ projectId, step: "design-pick" }, () =>
        runWithTools(getAgents().designPicker, designPickPrompt(prompt))
      )
      const preset = toolCallsToDesignPreset(toolCalls)
      turn.set({ output: preset?.name ?? "default design" })
      return preset
    })
  } catch (e) {
    console.warn("design pick failed, using the default design", e instanceof Error ? e.message : e)
    return null
  }
}

const picking = new Map<string, Promise<void>>()

/**
 * Picks and stores the design of a project that was just created, without making the person wait for it: the pick takes
 * about 2 s, which the workspace page spends loading. The first plan needs it, so the planner waits for designPicked.
 * A design chosen in the meantime is kept.
 */
export function startDesignPick(prompt: string, projectId: string) {
  const pick = pickDesignPreset(prompt, projectId)
    .then(async (preset) => {
      if (preset) await db.update(projects).set({ designDoc: preset.md }).where(and(eq(projects.id, projectId), isNull(projects.designDoc)))
    })
    .catch((e) => console.error("storing the picked design failed, using the default design", projectId, e))
    .finally(() => picking.delete(projectId))
  picking.set(projectId, pick)
}

/** Resolves once the project's design pick, if one is running, is stored. */
export const designPicked = (projectId: string) => picking.get(projectId)
