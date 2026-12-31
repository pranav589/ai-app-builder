// Routes the agents' Claude calls through the gateway's Anthropic-native /messages endpoint instead of
// /chat/completions, so prompts can be cached. The gateway ignores cache_control on /chat/completions
// (and silently drops a system prompt sent as content parts there), while /messages caches as Anthropic
// does: a repeated prefix costs ~0.1x (measured 2026-12-24). Every agent still speaks chat-completions
// through @openai/agents; this module only translates at the HTTP layer (a custom `fetch` for the
// OpenAI client), so the agents, the streamed tool-call accumulator and usage recording are unchanged.
//
// The gateway is always asked to stream, also for a caller that wants the whole reply at once: it answers a request
// that isn't streamed with an empty 500 once it has been generating for about 30 s (3 of 3 at ~31 s), while the same
// reply streamed arrives whole (24,000 tokens over 97 s; both measured 2026-12-31).

import type {
  ChatCompletion,
  ChatCompletionChunk,
  ChatCompletionContentPart,
  ChatCompletionCreateParams,
  ChatCompletionMessageParam,
  ChatCompletionTool,
  ChatCompletionToolChoiceOption,
} from "openai/resources/chat/completions"

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

const CACHE = { type: "ephemeral" } as const

type TextBlock = { type: "text"; text: string; cache_control?: typeof CACHE }
type ImageBlock = { type: "image"; source: { type: "base64"; media_type: string; data: string } | { type: "url"; url: string }; cache_control?: typeof CACHE }
type ToolUseBlock = { type: "tool_use"; id: string; name: string; input: unknown; cache_control?: typeof CACHE }
type ToolResultBlock = { type: "tool_result"; tool_use_id: string; content: string; cache_control?: typeof CACHE }
type Block = TextBlock | ImageBlock | ToolUseBlock | ToolResultBlock
type Message = { role: "user" | "assistant"; content: Block[] }

export type MessagesRequest = {
  model: string
  max_tokens: number
  system?: TextBlock[]
  messages: Message[]
  tools?: { name: string; description?: string; input_schema: unknown; cache_control?: typeof CACHE }[]
  tool_choice?: { type: "auto" | "any" | "none" | "tool"; name?: string; disable_parallel_tool_use?: boolean }
  thinking?: { type: "disabled" }
  output_config?: { effort: "low" | "medium" | "high" }
  stream: true
}

type Usage = {
  input_tokens?: number
  output_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  output_tokens_details?: { thinking_tokens?: number }
  cost?: number
  cost_details?: unknown
}

type MessagesResponse = {
  id: string
  model: string
  content: ({ type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: unknown } | { type: string })[]
  stop_reason: string | null
  usage: Usage
}

/** Only Claude models: anything else the gateway serves stays on /chat/completions. AI_MESSAGES_API=off turns this off. */
export const usesMessagesApi = (model: string) => process.env.AI_MESSAGES_API?.trim().toLowerCase() !== "off" && /^anthropic\//.test(model)

const textOf = (content: string | ChatCompletionContentPart[] | null | undefined): string =>
  typeof content === "string" ? content : (content ?? []).map((p) => (p.type === "text" ? p.text : "")).join("")

function partsToBlocks(content: string | ChatCompletionContentPart[]): Block[] {
  if (typeof content === "string") return content ? [{ type: "text", text: content }] : []
  const out: Block[] = []
  for (const p of content) {
    if (p.type === "text" && p.text) out.push({ type: "text", text: p.text })
    else if (p.type === "image_url") {
      const data = /^data:([^;]+);base64,(.*)$/s.exec(p.image_url.url)
      out.push({ type: "image", source: data ? { type: "base64", media_type: data[1], data: data[2] } : { type: "url", url: p.image_url.url } })
    }
  }
  return out
}

function parseArgs(json: string): unknown {
  try {
    return JSON.parse(json || "{}")
  } catch {
    return {}
  }
}

function toMessages(input: ChatCompletionMessageParam[]): { system: TextBlock[]; messages: Message[] } {
  const system: TextBlock[] = []
  const messages: Message[] = []
  const push = (role: Message["role"], blocks: Block[]) => {
    if (!blocks.length) return
    const last = messages.at(-1)
    // Tool results must arrive in one user turn right after the tool calls, so same-role turns are merged.
    if (last?.role === role) last.content.push(...blocks)
    else messages.push({ role, content: blocks })
  }
  for (const m of input) {
    if (m.role === "system" || m.role === "developer") {
      const text = textOf(m.content)
      if (text) system.push({ type: "text", text })
    } else if (m.role === "user") push("user", partsToBlocks(m.content))
    else if (m.role === "assistant") {
      const blocks: Block[] = []
      const text = textOf(m.content as string | ChatCompletionContentPart[] | null)
      if (text) blocks.push({ type: "text", text })
      for (const call of m.tool_calls ?? []) {
        if (call.type === "function") blocks.push({ type: "tool_use", id: call.id, name: call.function.name, input: parseArgs(call.function.arguments) })
      }
      push("assistant", blocks)
    } else if (m.role === "tool") push("user", [{ type: "tool_result", tool_use_id: m.tool_call_id, content: textOf(m.content) }])
  }
  return { system, messages }
}

function toToolChoice(choice: ChatCompletionToolChoiceOption | undefined, parallel: boolean | undefined): MessagesRequest["tool_choice"] {
  let out: MessagesRequest["tool_choice"]
  if (choice === "required") out = { type: "any" }
  else if (choice === "none") return { type: "none" }
  else if (choice && typeof choice === "object" && choice.type === "function") out = { type: "tool", name: choice.function.name }
  else if (choice === "auto" || parallel === false) out = { type: "auto" }
  if (out && parallel === false) out.disable_parallel_tool_use = true
  return out
}

/**
 * The /messages request for a chat-completions one. Cache breakpoints go on the last tool, the last system
 * block, a split first message's head and the last message: tools and instructions are the same for every call of an agent, and a repair
 * round resends the whole previous conversation, so it reads that from the cache too. A prefix shorter than
 * the model's minimum (512 tokens on Haiku 5.5) just isn't cached; nothing fails.
 */
export function toMessagesRequest(body: ChatCompletionCreateParams): MessagesRequest {
  const { system, messages } = toMessages(body.messages)
  const tools = (body.tools ?? [])
    .filter((t): t is Extract<ChatCompletionTool, { type: "function" }> => t.type === "function")
    .map((t) => ({ name: t.function.name, description: t.function.description, input_schema: t.function.parameters ?? { type: "object", properties: {} } }))
  const lastTool = tools.at(-1)
  if (lastTool) Object.assign(lastTool, { cache_control: CACHE })
  const lastSystem = system.at(-1)
  if (lastSystem) lastSystem.cache_control = CACHE
  // The fourth (and last allowed) breakpoint: a first message sent as several text parts (verify/run.ts Turn) has a
  // head shared by every call of a build, such as the app's design document, so the next screen reads it from the cache.
  const first = messages[0]?.content
  if (first && first.length > 1 && first.every((b) => b.type === "text")) first[0].cache_control = CACHE
  const lastBlock = messages.at(-1)?.content.at(-1)
  if (lastBlock) lastBlock.cache_control = CACHE

  const effort = body.reasoning_effort
  const req: MessagesRequest = {
    model: body.model,
    max_tokens: body.max_completion_tokens ?? body.max_tokens ?? 16_000,
    messages,
    ...(system.length && { system }),
    ...(tools.length && { tools }),
    stream: true,
  }
  const choice = toToolChoice(body.tool_choice, body.parallel_tool_calls ?? undefined)
  if (choice && tools.length) req.tool_choice = choice
  // temperature/top_p are left out: current Claude models refuse non-default values.
  if (effort === "none") req.thinking = { type: "disabled" }
  else if (effort) req.output_config = { effort: effort === "minimal" ? "low" : effort === "medium" || effort === "high" ? effort : "low" }
  return req
}

const FINISH: Record<string, ChatCompletion.Choice["finish_reason"]> = {
  end_turn: "stop",
  stop_sequence: "stop",
  tool_use: "tool_calls",
  max_tokens: "length",
  refusal: "content_filter",
}

/** Chat-completions usage, keeping the gateway's INR cost fields that usage/record.ts reads. */
export function toChatUsage(u: Usage) {
  const cached = u.cache_read_input_tokens ?? 0
  const prompt = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached
  const completion = u.output_tokens ?? 0
  return {
    prompt_tokens: prompt,
    completion_tokens: completion,
    total_tokens: prompt + completion,
    prompt_tokens_details: { cached_tokens: cached },
    completion_tokens_details: { reasoning_tokens: u.output_tokens_details?.thinking_tokens ?? 0 },
    ...(u.cost !== undefined && { cost: u.cost }),
    ...(u.cost_details !== undefined && { cost_details: u.cost_details }),
  }
}

export function toChatCompletion(r: MessagesResponse): ChatCompletion {
  let text = ""
  const toolCalls: ChatCompletion.Choice["message"]["tool_calls"] = []
  for (const b of r.content) {
    if (b.type === "text" && "text" in b) text += b.text
    else if (b.type === "tool_use" && "input" in b) toolCalls.push({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } })
  }
  return {
    id: r.id,
    object: "chat.completion",
    created: Math.floor(Date.now() / 1000),
    model: r.model,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: text || null, refusal: null, ...(toolCalls.length && { tool_calls: toolCalls }) },
        finish_reason: FINISH[r.stop_reason ?? ""] ?? "stop",
        logprobs: null,
      },
    ],
    usage: toChatUsage(r.usage) as ChatCompletion["usage"],
  }
}

type StreamEvent =
  | { type: "message_start"; message: { id: string; model: string; usage: Usage } }
  | { type: "content_block_start"; index: number; content_block: { type: string; id?: string; name?: string } }
  | { type: "content_block_delta"; index: number; delta: { type: string; text?: string; partial_json?: string } }
  | { type: "message_delta"; delta: { stop_reason: string | null }; usage?: Usage }
  | { type: "error"; error: unknown }
  | { type: "content_block_stop" | "message_stop" | "ping" }

/**
 * Turns /messages stream events into chat-completions chunks: text deltas, tool calls (name once, then
 * argument fragments, indexed by tool call), a finish chunk, and a final usage-only chunk as
 * `stream_options.include_usage` does. Thinking blocks are left out, as the chat endpoint left them out.
 */
export function chunkTranslator() {
  let id = ""
  let model = ""
  let usage: Usage = {}
  const toolIndex = new Map<number, number>()
  const chunk = (choices: ChatCompletionChunk["choices"], extra: Partial<ChatCompletionChunk> = {}): ChatCompletionChunk => ({
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices,
    ...extra,
  })
  const delta = (d: ChatCompletionChunk.Choice.Delta, finish: ChatCompletionChunk.Choice["finish_reason"] = null) => chunk([{ index: 0, delta: d, finish_reason: finish }])

  return (ev: StreamEvent): unknown[] => {
    switch (ev.type) {
      case "message_start":
        id = ev.message.id
        model = ev.message.model
        usage = { ...ev.message.usage }
        return [delta({ role: "assistant", content: "" })]
      case "content_block_start":
        if (ev.content_block.type !== "tool_use") return []
        toolIndex.set(ev.index, toolIndex.size)
        return [delta({ tool_calls: [{ index: toolIndex.get(ev.index)!, id: ev.content_block.id, type: "function", function: { name: ev.content_block.name, arguments: "" } }] })]
      case "content_block_delta":
        if (ev.delta.type === "text_delta" && ev.delta.text) return [delta({ content: ev.delta.text })]
        if (ev.delta.type === "input_json_delta" && ev.delta.partial_json && toolIndex.has(ev.index))
          return [delta({ tool_calls: [{ index: toolIndex.get(ev.index)!, function: { arguments: ev.delta.partial_json } }] })]
        return []
      case "message_delta":
        usage = { ...usage, ...ev.usage }
        return [delta({}, FINISH[ev.delta.stop_reason ?? ""] ?? "stop")]
      case "message_stop":
        return [chunk([], { usage: toChatUsage(usage) as ChatCompletionChunk["usage"] })]
      case "error":
        // The OpenAI client throws an APIError for a stream chunk carrying `error`.
        return [{ error: ev.error }]
      default:
        return []
    }
  }
}

/** The event on one line of a /messages stream, if it holds one. */
function eventOn(line: string): StreamEvent | undefined {
  if (!line.startsWith("data:")) return undefined
  try {
    return JSON.parse(line.slice(5).trim()) as StreamEvent
  } catch {
    return undefined
  }
}

/** Puts a streamed reply back together, for a caller that asked for it whole. An error, or a stream that stopped early, is `{ error }`. */
export function collectStream(sse: string): MessagesResponse | { error: unknown } {
  let reply: MessagesResponse | undefined
  const blocks = new Map<number, { type: string; id: string; name: string; body: string }>()
  for (const line of sse.split("\n")) {
    const ev = eventOn(line)
    if (ev?.type === "error") return { error: ev.error }
    if (ev?.type === "message_start") reply = { id: ev.message.id, model: ev.message.model, content: [], stop_reason: null, usage: ev.message.usage }
    else if (ev?.type === "content_block_start") blocks.set(ev.index, { type: ev.content_block.type, id: ev.content_block.id ?? "", name: ev.content_block.name ?? "", body: "" })
    else if (ev?.type === "content_block_delta") {
      const block = blocks.get(ev.index)
      if (block) block.body += ev.delta.text ?? ev.delta.partial_json ?? ""
    } else if (ev?.type === "message_delta" && reply) {
      reply.stop_reason = ev.delta.stop_reason
      reply.usage = { ...reply.usage, ...ev.usage }
    } else if (ev?.type === "message_stop" && reply) {
      reply.content = [...blocks.values()].map((b) => (b.type === "tool_use" ? { type: "tool_use", id: b.id, name: b.name, input: parseArgs(b.body) } : { type: b.type, text: b.body }))
      return reply
    }
  }
  return { error: { message: "The AI provider stopped before the reply was finished" } }
}

function translateStream(body: ReadableStream<Uint8Array>): ReadableStream<Uint8Array> {
  const translate = chunkTranslator()
  const decoder = new TextDecoder()
  const encoder = new TextEncoder()
  let buffer = ""
  const emit = (controller: TransformStreamDefaultController<Uint8Array>, line: string) => {
    const ev = eventOn(line)
    if (!ev) return
    for (const out of translate(ev)) controller.enqueue(encoder.encode(`data: ${JSON.stringify(out)}\n\n`))
  }
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(bytes, controller) {
        buffer += decoder.decode(bytes, { stream: true })
        const lines = buffer.split("\n")
        buffer = lines.pop() ?? ""
        for (const line of lines) emit(controller, line)
      },
      flush(controller) {
        emit(controller, buffer)
        controller.enqueue(encoder.encode("data: [DONE]\n\n"))
      },
    })
  )
}

/**
 * The OpenAI client's `fetch`: a /chat/completions POST for a Claude model goes to the sibling /messages
 * endpoint, translated both ways; everything else passes through untouched. Error bodies already have the
 * `{ error: { message } }` shape the OpenAI client reads, so they pass through as they are.
 */
export function messagesFetch(base: Fetch = fetch): Fetch {
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url
    if (!url.endsWith("/chat/completions") || init?.method !== "POST" || typeof init.body !== "string") return base(input, init)
    const body = JSON.parse(init.body) as ChatCompletionCreateParams
    if (!usesMessagesApi(body.model)) return base(input, init)

    const headers = new Headers(init.headers)
    headers.set("anthropic-version", "2023-06-01")
    const res = await base(url.replace(/\/chat\/completions$/, "/messages"), { ...init, headers, body: JSON.stringify(toMessagesRequest(body)) })
    if (!res.ok || !res.body) return res
    if (body.stream) return new Response(translateStream(res.body), { status: res.status, headers: { "content-type": "text/event-stream" } })
    const reply = collectStream(await res.text())
    return "error" in reply ? Response.json(reply, { status: 502 }) : Response.json(toChatCompletion(reply))
  }
}
