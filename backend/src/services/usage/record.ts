import type { Agent } from "@openai/agents"

import { db, llmUsage } from "@/db"
import { modelNameOf } from "@/lib/agent/config"
import { addUncached, currentUsageContext } from "./context"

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
  return (result.rawResponses?.at(-1)?.providerData as { usage?: RawUsage } | undefined)?.usage
}

/** Whether a finished non-streaming run was cut short by a length limit: ours, or a lower one the gateway set (it gives less room when the wallet is nearly empty). */
export function ranOutOfRoom(result: { rawResponses: { providerData?: unknown }[] }): boolean {
  const reply = result.rawResponses?.at(-1)?.providerData as { choices?: { finish_reason?: string }[] } | undefined
  return reply?.choices?.[0]?.finish_reason === "length"
}

/** Claude's cache prices, as a share of the normal input price: storing a prompt for 5 minutes, and reading it back. */
const CACHE_WRITE = 1.25
const CACHE_READ = 0.1
/** Measured on our instructions (2026-12-29: the coder's 100,552 characters are 36,059 tokens); rounded so the estimate stays a little under. */
const CHARS_PER_TOKEN = 2.8

/**
 * What a call paid on top because our fixed instructions and tools were no longer in the prompt cache (it lasts 5
 * minutes). They are the same for everyone, so whether they were still there is luck, not something the person used.
 */
export function uncachedInstructionsInr(agent: Agent, raw: RawUsage): number {
  const promptInr = raw.cost_details?.prompt_cost_inr
  if (!promptInr || typeof agent.instructions !== "string") return 0
  const tools = agent.tools.map((t) => (t.type === "function" ? { name: t.name, description: t.description, input_schema: t.parameters } : {}))
  const fixed = (agent.instructions.length + JSON.stringify(tools).length) / CHARS_PER_TOKEN
  const cached = raw.prompt_tokens_details?.cached_tokens ?? 0
  const uncached = Math.max(0, (raw.prompt_tokens ?? 0) - cached)
  const missed = Math.min(uncached, Math.max(0, fixed - cached))
  const inrPerToken = promptInr / (CACHE_READ * cached + CACHE_WRITE * uncached)
  return missed ? missed * (CACHE_WRITE - CACHE_READ) * inrPerToken : 0
}

/**
 * Stores one model call. Fire-and-forget and never throws: spend tracking must not slow
 * a build down or fail it.
 */
export function recordModelCall(agent: Agent, raw: RawUsage | undefined, ms: number): void {
  if (!raw) return
  addUncached(uncachedInstructionsInr(agent, raw))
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
