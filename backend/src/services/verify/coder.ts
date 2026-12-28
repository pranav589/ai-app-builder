import { Agent, assistant, run as runAgent, user } from "@openai/agents"

import { getCoderModel, reasoningEffort, reasoningProviderData, toolCallingMode, type ToolCallingMode } from "@/lib/agent/config"
import { VERIFIED_CODER_INSTRUCTIONS } from "./prompts"
import type { ModelAdapter, Turn } from "./run"
import { logTiming } from "../timing"
import { rawUsageOf, recordModelCall } from "../usage/record"
import { compactNudge, looksLikeCutoff, retryDelayMs } from "./retry"
import { CODER_TOOLS, stopAfterToolCalls, type ToolCallLog } from "./tools"

const agentsByMode = new Map<ToolCallingMode, Agent>()

/** AI_TOOL_CALLING=off (config.ts's toolCallingMode) is a manual kill switch: no tools attached at all. */
function agent() {
  const mode = toolCallingMode()
  let coder = agentsByMode.get(mode)
  if (!coder) {
    coder = new Agent({
      name: "Verified coder",
      instructions: VERIFIED_CODER_INSTRUCTIONS,
      model: getCoderModel(),
      modelSettings: { maxTokens: 12_000, reasoning: { effort: reasoningEffort("coder") }, providerData: reasoningProviderData("coder") },
      ...(mode === "off" ? {} : { tools: CODER_TOOLS, toolUseBehavior: stopAfterToolCalls }),
    })
    agentsByMode.set(mode, coder)
  }
  return coder
}

/** The coder agents' input. A user turn in parts becomes one message with a text part each. */
export const toAgentInput = (turns: Turn[]) =>
  turns.map((t) => (t.role === "assistant" ? assistant(t.content) : user(typeof t.content === "string" ? t.content : t.content.map((text) => ({ type: "input_text" as const, text })))))

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Calls the coder model once, non-streaming: tool calls always come back
 * correctly from the SDK this way (confirmed live, docs/tool-calling plan
 * Phase 1 -- streaming tool calls hit a gateway/SDK bug this path avoids
 * entirely). Retried on a failure, longer for a gateway outage (retry.ts).
 * With `onDelta`, reveals each written/edited file's content once the whole
 * reply has arrived (not character by character -- the per-file completion
 * progress the live-typing UX moved to, since tool-call arguments don't
 * stream as readable code anyway); without it, the caller just gets the
 * final `ModelReply`.
 */
// How many times a cutoff (retry.ts looksLikeCutoff) is answered with a smaller rewrite before giving up.
const MAX_COMPACT_RETRIES = 2

export const coderAdapter: ModelAdapter = async (turns, onDelta) => {
  const t0 = Date.now()
  let compact = 0
  // Counts plain failures only, so a cutoff doesn't use up the longer waits meant for a real outage.
  let failures = 0
  for (;;) {
    const started = Date.now()
    try {
      const context: ToolCallLog = []
      const input = toAgentInput(compact ? [...turns, { role: "user", content: compactNudge(compact) }] : turns)
      const result = await runAgent(agent(), input, { maxTurns: 1, context })
      const text = typeof result.finalOutput === "string" ? result.finalOutput : ""
      if (onDelta) {
        for (const call of context) {
          if (call.name === "write_file") onDelta((call.args as { content: string }).content)
        }
      }
      recordModelCall(agent(), rawUsageOf(result), Date.now() - started)
      const usage = result.rawResponses.at(-1)?.usage
      logTiming("agent", '"Verified coder"', Date.now() - t0, `attempts=${failures + compact + 1}${compact ? ` compact=${compact}` : ""} in=${usage?.inputTokens ?? "?"} out=${usage?.outputTokens ?? "?"} calls=${context.map((c) => c.name).join(",") || "none"}`)
      return { text, toolCalls: context, modelMs: Date.now() - t0, tokens: usage ? { prompt: usage.inputTokens, completion: usage.outputTokens } : undefined }
    } catch (e) {
      if (compact < MAX_COMPACT_RETRIES && looksLikeCutoff(e, Date.now() - started)) {
        compact++
        console.warn(`verified coder call was cut off after ${Math.round((Date.now() - started) / 1000)}s, rewriting smaller (try ${compact} of ${MAX_COMPACT_RETRIES})`)
        continue
      }
      failures++
      const delay = retryDelayMs(failures, e)
      if (delay === null) throw e
      console.warn(`verified coder call failed (attempt ${failures}), retrying in ${delay / 1000}s`, e instanceof Error ? e.message : e)
      await sleep(delay)
    }
  }
}
