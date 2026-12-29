// Turns a model call's wire bytes into the fields a span shows. Runs in the background writer only.

import type { RawUsage } from "../usage/record"
import type { TraceToolCall } from "@app/shared/trace-types"

export type ParsedCall = {
  model?: string
  messages: unknown[]
  tools?: unknown
  settings: Record<string, unknown>
  text: string
  toolCalls: TraceToolCall[]
  finishReason?: string
  usage?: RawUsage
  error?: string
}

type Choice = {
  finish_reason?: string | null
  message?: { content?: string | null; tool_calls?: { function?: { name?: string; arguments?: string } }[] }
  delta?: { content?: string | null; tool_calls?: { index: number; function?: { name?: string; arguments?: string } }[] }
}
type Reply = { choices?: Choice[]; usage?: RawUsage; error?: { message?: string } }

const json = <T>(text: string): T | undefined => {
  try {
    return JSON.parse(text) as T
  } catch {
    return undefined
  }
}

export function parseCall(request: string, reply: Uint8Array[]): ParsedCall {
  const { model, messages, tools, stream, ...settings } = json<{ model?: string; messages?: unknown[]; tools?: unknown; stream?: boolean } & Record<string, unknown>>(request) ?? {}
  const out: ParsedCall = { model, messages: messages ?? [], tools, settings, text: "", toolCalls: [] }
  const body = Buffer.concat(reply).toString("utf8")
  const replies = stream
    ? body.split("\n").flatMap((line) => (line.startsWith("data:") ? (json<Reply>(line.slice(5).trim()) ?? []) : []))
    : [json<Reply>(body) ?? ({} as Reply)]
  const calls = new Map<number, TraceToolCall>()
  for (const r of replies) {
    out.usage = r.usage ?? out.usage
    out.error = r.error?.message ?? out.error
    const choice = r.choices?.[0]
    if (!choice) continue
    out.finishReason = choice.finish_reason ?? out.finishReason
    out.text += choice.message?.content ?? choice.delta?.content ?? ""
    choice.message?.tool_calls?.forEach((c, i) => calls.set(i, { name: c.function?.name ?? "", arguments: c.function?.arguments ?? "" }))
    for (const c of choice.delta?.tool_calls ?? []) {
      const call = calls.get(c.index) ?? { name: "", arguments: "" }
      // The name comes once per call, but the gateway may repeat it on every chunk (agent/tool-call-stream.ts).
      call.name ||= c.function?.name ?? ""
      call.arguments += c.function?.arguments ?? ""
      calls.set(c.index, call)
    }
  }
  out.toolCalls = [...calls.values()]
  // An error answered as a plain body (not a stream) on a streamed request.
  if (stream && !replies.length) out.error = json<Reply>(body)?.error?.message
  return out
}
