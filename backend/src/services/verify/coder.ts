import { Agent, assistant, run as runAgent, user } from "@openai/agents"

import { getCoderModel, getStrongModel, reasoningEffort, reasoningProviderData, toolCallingMode, type ToolCallingMode } from "@/lib/agent/config"
import { retryWithMoreRoom } from "@/lib/agent/more-room"
import { SCREEN_CODER_INSTRUCTIONS, VERIFIED_CODER_INSTRUCTIONS } from "./prompts"
import type { ModelAdapter, Turn } from "./run"
import { logTiming } from "../timing"
import { traceAgent, traceSpan } from "../tracing/context"
import { withUsageContext } from "../usage/context"
import { ranOutOfRoom, rawUsageOf, recordModelCall } from "../usage/record"
import { ChangeTooLongError, compactNudge, looksLikeCutoff, retryDelayMs } from "./retry"
import { CODER_TOOLS, SCREEN_TOOLS, stopAfterToolCalls, type ToolCallLog } from "./tools"

/** "screen" writes a new screen of an approved plan (and repairs that draft); "edit" is every change to an app that exists. */
type CoderJob = "screen" | "edit"

/** An edit can change several screens in one reply; a new screen is one file and its parts. */
const MAX_TOKENS: Record<CoderJob, number> = { screen: 12_000, edit: 24_000 }

const agents = new Map<string, Agent>()

/** AI_TOOL_CALLING=off (config.ts's toolCallingMode) is a manual kill switch: no tools attached at all. */
function agent(job: CoderJob, wantStrong = false) {
  const mode: ToolCallingMode = toolCallingMode()
  const strong = wantStrong ? getStrongModel() : null
  const key = `${job} ${mode}${strong ? " strong" : ""}`
  let coder = agents.get(key)
  if (!coder) {
    coder = new Agent({
      name: "Verified coder",
      instructions: job === "screen" ? SCREEN_CODER_INSTRUCTIONS : VERIFIED_CODER_INSTRUCTIONS,
      model: strong ?? getCoderModel(),
      modelSettings: { maxTokens: MAX_TOKENS[job], reasoning: { effort: reasoningEffort("coder") }, providerData: reasoningProviderData("coder") },
      ...(mode === "off" ? {} : { tools: job === "screen" ? SCREEN_TOOLS : CODER_TOOLS, toolUseBehavior: stopAfterToolCalls }),
    })
    agents.set(key, coder)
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
// How many times a reply that was too long (retry.ts compactNudge) is answered with a smaller rewrite before giving up.
const MAX_COMPACT_RETRIES = 2

const adapterFor = (job: CoderJob): ModelAdapter => async (turns, onDelta, opts) => {
  let coder = agent(job, opts?.strong)
  let roomier = false
  const t0 = Date.now()
  let compact = 0
  let why: "time" | "length" = "time"
  // Counts plain failures only, so a cutoff doesn't use up the longer waits meant for a real outage.
  let failures = 0
  for (;;) {
    const started = Date.now()
    try {
      const context: ToolCallLog = []
      const input = toAgentInput(compact ? [...turns, { role: "user", content: compactNudge(compact, why) }] : turns)
      const result = await traceAgent(coder.name, () => runAgent(coder, input, { maxTurns: 1, context }))
      const text = typeof result.finalOutput === "string" ? result.finalOutput : ""
      const usage = result.rawResponses.at(-1)?.usage
      const record = () => recordModelCall(coder, rawUsageOf(result), Date.now() - started)
      // It ran out of room partway: the files it did finish are half a change, which would pass the checks and be saved as the whole one.
      if (ranOutOfRoom(result)) {
        withUsageContext({ repair: true }, record)
        if (compact === MAX_COMPACT_RETRIES) throw new ChangeTooLongError("The change was too long to write in one reply")
        compact++
        why = "length"
        console.warn(`verified coder reply was cut short at ${usage?.outputTokens ?? "?"} tokens, rewriting smaller (try ${compact} of ${MAX_COMPACT_RETRIES})`)
        continue
      }
      if (onDelta) {
        for (const call of context) {
          if (call.name === "write_file") onDelta((call.args as { content: string }).content)
        }
      }
      record()
      logTiming("agent", '"Verified coder"', Date.now() - t0, `attempts=${failures + compact + 1}${compact ? ` compact=${compact}` : ""} in=${usage?.inputTokens ?? "?"} out=${usage?.outputTokens ?? "?"} calls=${context.map((c) => c.name).join(",") || "none"}`)
      return { text, toolCalls: context, modelMs: Date.now() - t0, tokens: usage ? { prompt: usage.inputTokens, completion: usage.outputTokens } : undefined }
    } catch (e) {
      if (e instanceof ChangeTooLongError) throw e
      const withRoom = roomier ? null : retryWithMoreRoom(coder, e instanceof Error ? e.message : String(e))
      if (withRoom) {
        coder = withRoom
        roomier = true
        console.warn("verified coder spent its whole reply thinking, asking again with thinking off and more room")
        continue
      }
      if (compact < MAX_COMPACT_RETRIES && looksLikeCutoff(e, Date.now() - started)) {
        compact++
        why = "time"
        console.warn(`verified coder call was cut off after ${Math.round((Date.now() - started) / 1000)}s, rewriting smaller (try ${compact} of ${MAX_COMPACT_RETRIES})`)
        continue
      }
      failures++
      const delay = retryDelayMs(failures, e)
      if (delay === null) throw e
      console.warn(`verified coder call failed (attempt ${failures}), retrying in ${delay / 1000}s`, e instanceof Error ? e.message : e)
      await traceSpan("step", "wait before retry", () => sleep(delay))
    }
  }
}

export const coderAdapter = adapterFor("edit")
export const screenCoderAdapter = adapterFor("screen")
