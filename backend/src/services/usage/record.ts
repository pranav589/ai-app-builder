import type { Agent } from "@openai/agents"

import { db, llmUsage } from "@/db"
import { modelNameOf } from "@/lib/agent/config"
import { currentUsageContext } from "./context"

/** The gateway's `usage` object: OpenAI's shape plus a `cost` (INR) the SDK's own Usage type drops. */
export type RawUsage = {
  prompt_tokens?: number
  completion_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number } | null
  completion_tokens_details?: { reasoning_tokens?: number } | null
  cost?: number
  cost_details?: { prompt_cost_inr?: number; completion_cost_inr?: number } | null
}

type CallMeta = { agent: string; model: string; ms?: number }

export function usageRow(raw: RawUsage, meta: CallMeta): typeof llmUsage.$inferInsert {
  const { runId, projectId, step, screenId, repair } = currentUsageContext()
  return {
    runId,
    projectId,
    step,
    screenId,
    isRepair: repair ?? false,
    agent: meta.agent,
    model: meta.model,
    inputTokens: raw.prompt_tokens ?? 0,
    outputTokens: raw.completion_tokens ?? 0,
    cachedTokens: raw.prompt_tokens_details?.cached_tokens ?? 0,
    reasoningTokens: raw.completion_tokens_details?.reasoning_tokens ?? 0,
    costInr: typeof raw.cost === "number" ? raw.cost : null,
    promptCostInr: raw.cost_details?.prompt_cost_inr ?? null,
    completionCostInr: raw.cost_details?.completion_cost_inr ?? null,
    ms: meta.ms === undefined ? null : Math.round(meta.ms),
  }
}

/** The raw usage of a finished non-streaming run (the SDK keeps the gateway's reply as `providerData`). */
export function rawUsageOf(result: { rawResponses: { providerData?: unknown }[] }): RawUsage | undefined {
  return (result.rawResponses.at(-1)?.providerData as { usage?: RawUsage } | undefined)?.usage
}

/**
 * Stores one model call. Fire-and-forget and never throws: spend tracking must not slow
 * a build down or fail it.
 */
export function recordModelCall(agent: Agent, raw: RawUsage | undefined, ms: number): void {
  if (!raw) return
  const write = db
    .insert(llmUsage)
    .values(usageRow(raw, { agent: agent.name, model: modelNameOf(agent.model), ms }))
    .then(
      () => {},
      (e) => console.warn("recording model usage failed", e instanceof Error ? e.message : e)
    )
  writing.add(write)
  void write.finally(() => writing.delete(write))
}

const writing = new Set<Promise<void>>()

/** Resolves once every usage row already sent has been written, for a caller about to move rows between runs. */
export const usageFlushed = (): Promise<unknown> => Promise.all([...writing])
