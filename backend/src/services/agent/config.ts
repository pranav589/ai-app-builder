import OpenAI from "openai"
import { OpenAIChatCompletionsModel, setTracingDisabled } from "@openai/agents"

import { createLimiter, limitFetch } from "../limiter"
import { messagesFetch } from "./messages-api"
import { inBackground } from "../usage/context"
import { stampQueued, traceFetch } from "../tracing/fetch"

// The AI gateway (AI_BASE_URL) is OpenAI-compatible and serves /chat/completions
// only (no Responses API), but it does pass real tool/function calls through --
// confirmed live (scripts/probe-tool-calling.ts): non-streaming tool calls come
// back correctly; streaming tool calls need lib/agent/tool-call-stream.ts's own
// chunk accumulator, since the gateway resends a tool's full name on every
// delta chunk instead of once, which corrupts @openai/agents-openai's own
// accumulator. Every agent acts through real tool calls now (lib/verify/tools.ts,
// lib/agent/tools.ts); the old tagged-block parsers in lib/agent/protocol.ts and
// lib/verify/protocol.ts stay only as the fallback path for when a reply has no
// tool call at all.

// Tracing would try to export to api.openai.com with a key that isn't one.
setTracingDisabled(true)

let client: OpenAI | null = null
let coderClient: OpenAI | null = null
let model: OpenAIChatCompletionsModel | null = null
let fastModel: OpenAIChatCompletionsModel | null = null
let coderModel: OpenAIChatCompletionsModel | null = null
let strongModel: OpenAIChatCompletionsModel | null = null

export class AgentConfigError extends Error {}

function createClient(maxRetries: number) {
  const apiKey = process.env.AI_API_KEY
  const baseURL = process.env.AI_BASE_URL
  if (!apiKey || !baseURL || !process.env.AI_MODEL) {
    throw new AgentConfigError("AI_API_KEY, AI_BASE_URL and AI_MODEL must be set")
  }
  // The gateway can sit silent for a long time before the first token, so the timeout is generous.
  return new OpenAI({ apiKey, baseURL, timeout: 180_000, maxRetries, fetch: stampQueued(limitFetch(modelCalls, traceFetch(messagesFetch()), inBackground)) })
}

/**
 * Model calls at once across every run, so more runs at once can't trip the gateway's rate limit. Measured on the
 * gateway 2026-12-26 with 1-token calls: 12 at once all answered, at 24 two of them got a 429. Calls over the cap
 * wait in order; a 429 that still gets through is retried (verify/retry.ts).
 */
const MAX_CALLS = Math.max(1, Number(process.env.AI_MAX_CONCURRENT_CALLS) || 16)
// A quarter of the calls are kept for edits and replies, so builds can't take every slot.
const modelCalls = createLimiter(MAX_CALLS, Math.ceil(MAX_CALLS / 4))

/** Model calls going now and waiting for a slot, for the [mem] line. */
export const modelCallLoad = () => modelCalls.load()

// One retry covers transient gateway errors.
const getClient = () => (client ??= createClient(1))

/** The gateway client for a plain chat call outside the agents: a generated app's Tendril AI (services/app-ai). */
export const gatewayClient = () => getClient()

/**
 * The coder never retries inside the SDK: a reply the gateway cuts off at ~30s fails the same way again, so
 * the SDK's own retry only doubled the wait (~62s) before the coder (verify/coder.ts) could ask for a smaller rewrite.
 */
const getCoderClient = () => (coderClient ??= createClient(0))

export type ReasoningEffort = "none" | "minimal" | "low" | "medium" | "high"
const EFFORTS: ReasoningEffort[] = ["none", "minimal", "low", "medium", "high"]

/**
 * How much hidden reasoning the model may do before answering. Reasoning
 * tokens are billed and streamed to nobody: on long code files the default
 * spent ~11k tokens (~45s) before the first visible line. "low" roughly
 * halves that; "none" is fastest. Set with AI_REASONING_EFFORT, or for one
 * role with AI_REASONING_EFFORT_PLANNER / AI_REASONING_EFFORT_CODER.
 */
export function reasoningEffort(role?: "planner" | "coder"): ReasoningEffort {
  const own = role && process.env[`AI_REASONING_EFFORT_${role.toUpperCase()}`]
  const v = (own || process.env.AI_REASONING_EFFORT)?.trim().toLowerCase() as ReasoningEffort | undefined
  return v && EFFORTS.includes(v) ? v : "low"
}

/**
 * Extra request fields for gateways with their own reasoning switch.
 * OpenRouter takes a `reasoning` object (and drops `reasoning_effort` for
 * some models), so send its form too.
 */
export function reasoningProviderData(role?: "planner" | "coder"): Record<string, unknown> {
  if (!/openrouter\.ai/i.test(process.env.AI_BASE_URL ?? "")) return {}
  const effort = reasoningEffort(role)
  return { reasoning: effort === "none" ? { enabled: false } : { effort: effort === "minimal" ? "low" : effort } }
}

export type ToolCallingMode = "on" | "off"

/**
 * Whether agents act through real tool calls (the default) or get no tools
 * attached at all. "off" is a manual emergency kill switch, not a polished
 * parallel path: every prompt now only describes tool-calling (Phase 3 of
 * docs' tool-calling plan replaced the tagged-text instructions rather than
 * keeping both), so "off" degrades to each path's existing "nothing useful
 * came back" fallback (fallback themes, template-only shell, an unfixed
 * file, no plan/edit) instead of a working tagged reply. Set AI_TOOL_CALLING=off
 * only to rule out tool-calling itself while debugging; revert the prompts
 * from git history for a real tagged-text fallback.
 */
export function toolCallingMode(): ToolCallingMode {
  return process.env.AI_TOOL_CALLING?.trim().toLowerCase() === "off" ? "off" : "on"
}

// The SDK's model object hides its model id; usage records need it.
const modelNames = new WeakMap<object, string>()
function named(m: OpenAIChatCompletionsModel, name: string) {
  modelNames.set(m, name)
  return m
}
export const modelNameOf = (m: unknown): string => (typeof m === "string" ? m : modelNames.get(m as object)) ?? "unknown"

/** The main model: planning conversations, the app shell and screens. */
export function getModel() {
  model ??= named(new OpenAIChatCompletionsModel(getClient(), process.env.AI_MODEL!), process.env.AI_MODEL!)
  return model
}

/**
 * A faster model for support work (themes + data, code fixes, edits).
 * Set AI_MODEL_FAST to a high-throughput model; without it the main model is used.
 */
export function getFastModel() {
  const name = process.env.AI_MODEL_FAST?.trim()
  if (!name) return getModel()
  fastModel ??= named(new OpenAIChatCompletionsModel(getClient(), name), name)
  return fastModel
}

/**
 * The coder model (writes ChangeSets through the change gateway). Set
 * AI_MODEL_CODER to a model good at small, precise diffs; without it the
 * main model is used.
 */
export function getCoderModel() {
  const name = process.env.AI_MODEL_CODER?.trim() || process.env.AI_MODEL!
  coderModel ??= named(new OpenAIChatCompletionsModel(getCoderClient(), name), name)
  return coderModel
}

/**
 * The model a repair moves to once the usual one has failed the same change twice (verify/run.ts). Set AI_MODEL_STRONG;
 * without it, or when it is the coder's own model, there is nothing to move to and repairs stay where they are. It costs
 * many times more per call, so it is never the first to try.
 */
export function getStrongModel(): OpenAIChatCompletionsModel | null {
  const name = process.env.AI_MODEL_STRONG?.trim()
  if (!name || name === (process.env.AI_MODEL_CODER?.trim() || process.env.AI_MODEL)) return null
  strongModel ??= named(new OpenAIChatCompletionsModel(getCoderClient(), name), name)
  return strongModel
}
