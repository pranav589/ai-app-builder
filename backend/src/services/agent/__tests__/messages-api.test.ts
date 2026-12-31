import { afterEach, describe, expect, it, vi } from "vitest"

import { chunkTranslator, messagesFetch, toChatCompletion, toMessagesRequest, usesMessagesApi } from "../messages-api"

const tool = (name: string) => ({ type: "function" as const, function: { name, description: `${name} tool`, parameters: { type: "object", properties: {} } } })

describe("toMessagesRequest", () => {
  it("moves instructions to system and marks tools, system and the last message for caching", () => {
    const req = toMessagesRequest({
      model: "anthropic/claude-haiku-5.5",
      max_tokens: 12000,
      reasoning_effort: "low",
      tools: [tool("write_file"), tool("edit_file")],
      messages: [
        { role: "system", content: "You write screens." },
        { role: "user", content: "Build the home screen." },
      ],
    })
    expect(req.system).toEqual([{ type: "text", text: "You write screens.", cache_control: { type: "ephemeral" } }])
    expect(req.tools?.map((t) => t.cache_control)).toEqual([undefined, { type: "ephemeral" }])
    expect(req.tools?.[0]).toMatchObject({ name: "write_file", input_schema: { type: "object" } })
    expect(req.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Build the home screen.", cache_control: { type: "ephemeral" } }] }])
    expect(req).toMatchObject({ max_tokens: 12000, output_config: { effort: "low" } })
    expect(req).not.toHaveProperty("temperature")
  })

  it("caches the head of a first message sent in parts, so calls sharing it read it from the cache", () => {
    const req = toMessagesRequest({
      model: "anthropic/claude-haiku-5.5",
      messages: [
        { role: "user", content: [{ type: "text", text: "The app's design document." }, { type: "text", text: "Write the home screen." }] },
        { role: "assistant", content: "Done." },
        { role: "user", content: "Fix the import." },
      ],
    })
    expect(req.messages[0].content.map((b) => b.cache_control)).toEqual([{ type: "ephemeral" }, undefined])
    expect(req.messages[2].content[0].cache_control).toEqual({ type: "ephemeral" })
  })

  it("turns tool calls and their results into tool_use and one merged tool_result turn", () => {
    const req = toMessagesRequest({
      model: "anthropic/claude-haiku-5.5",
      messages: [
        { role: "user", content: "go" },
        {
          role: "assistant",
          content: "Writing.",
          tool_calls: [
            { id: "a", type: "function", function: { name: "write_file", arguments: '{"path":"x"}' } },
            { id: "b", type: "function", function: { name: "edit_file", arguments: "" } },
          ],
        },
        { role: "tool", tool_call_id: "a", content: "ok" },
        { role: "tool", tool_call_id: "b", content: "ok" },
      ],
    })
    expect(req.messages[1]).toEqual({
      role: "assistant",
      content: [
        { type: "text", text: "Writing." },
        { type: "tool_use", id: "a", name: "write_file", input: { path: "x" } },
        { type: "tool_use", id: "b", name: "edit_file", input: {} },
      ],
    })
    expect(req.messages[2].role).toBe("user")
    expect(req.messages[2].content.map((b) => b.type)).toEqual(["tool_result", "tool_result"])
  })

  it("maps reasoning effort none to thinking off, and the tool choice", () => {
    const req = toMessagesRequest({ model: "m", reasoning_effort: "none", tool_choice: "required", parallel_tool_calls: false, tools: [tool("t")], messages: [{ role: "user", content: "x" }] })
    expect(req.thinking).toEqual({ type: "disabled" })
    expect(req.tool_choice).toEqual({ type: "any", disable_parallel_tool_use: true })
  })
})

describe("toChatCompletion", () => {
  it("returns text, tool calls, finish reason and usage with the cached share and INR cost", () => {
    const out = toChatCompletion({
      id: "msg_1",
      model: "claude-haiku-5-5",
      stop_reason: "tool_use",
      content: [
        { type: "thinking" },
        { type: "text", text: "Done." },
        { type: "tool_use", id: "t1", name: "write_file", input: { path: "a" } },
      ],
      usage: { input_tokens: 12, cache_read_input_tokens: 3000, cache_creation_input_tokens: 100, output_tokens: 50, cost: 0.5, cost_details: { prompt_cost_inr: 0.2 } },
    })
    const choice = out.choices[0]
    expect(choice.message.content).toBe("Done.")
    expect(choice.message.tool_calls).toEqual([{ id: "t1", type: "function", function: { name: "write_file", arguments: '{"path":"a"}' } }])
    expect(choice.finish_reason).toBe("tool_calls")
    expect(out.usage).toMatchObject({ prompt_tokens: 3112, completion_tokens: 50, prompt_tokens_details: { cached_tokens: 3000 }, cost: 0.5, cost_details: { prompt_cost_inr: 0.2 } })
  })

  it("reports a cut-off reply as length", () => {
    expect(toChatCompletion({ id: "m", model: "x", stop_reason: "max_tokens", content: [], usage: {} }).choices[0].finish_reason).toBe("length")
  })
})

describe("chunkTranslator", () => {
  it("streams text, one tool call with its name once, a finish chunk and a usage chunk", () => {
    const t = chunkTranslator()
    const out = [
      { type: "message_start", message: { id: "m1", model: "x", usage: { input_tokens: 10, cache_read_input_tokens: 500 } } },
      { type: "content_block_start", index: 0, content_block: { type: "thinking" } },
      { type: "content_block_delta", index: 0, delta: { type: "thinking_delta" } },
      { type: "content_block_start", index: 1, content_block: { type: "text" } },
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "Hi" } },
      { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "t1", name: "classify" } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"route"' } },
      { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: ':"edit"}' } },
      { type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 20, cost: 0.01 } },
      { type: "message_stop" },
    ].flatMap((ev) => t(ev as Parameters<typeof t>[0])) as { choices: { delta: Record<string, unknown>; finish_reason: string | null }[]; usage?: Record<string, unknown> }[]

    const deltas = out.flatMap((c) => c.choices.map((ch) => ch.delta))
    expect(deltas.map((d) => d.content).filter(Boolean)).toEqual(["Hi"])
    const calls = deltas.flatMap((d) => (d.tool_calls as { index: number; function: { name?: string; arguments: string } }[] | undefined) ?? [])
    expect(calls.filter((c) => c.function.name).map((c) => c.function.name)).toEqual(["classify"])
    expect(calls.every((c) => c.index === 0)).toBe(true)
    expect(calls.map((c) => c.function.arguments).join("")).toBe('{"route":"edit"}')
    expect(out.at(-2)?.choices[0].finish_reason).toBe("tool_calls")
    expect(out.at(-1)?.usage).toMatchObject({ prompt_tokens: 510, completion_tokens: 20, prompt_tokens_details: { cached_tokens: 500 }, cost: 0.01 })
  })
})

const START = '{"type":"message_start","message":{"id":"m","model":"x","usage":{"input_tokens":7}}}'
const sse = (...events: string[]) => new Response(events.map((d) => `event: x\ndata: ${d}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } })

describe("messagesFetch", () => {
  afterEach(() => {
    delete process.env.AI_MESSAGES_API
  })

  const call = (model: string, stream = false) => ({ method: "POST", body: JSON.stringify({ model, stream, messages: [{ role: "user", content: "hi" }] }) })

  it("sends Claude chat calls to /messages and leaves other models alone", async () => {
    const base = vi.fn(async (url: string | URL | Request, _init?: RequestInit) =>
      String(url).endsWith("/messages") ? sse(START, '{"type":"content_block_start","index":0,"content_block":{"type":"text"}}', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"yo"}}', '{"type":"message_stop"}') : Response.json({ passthrough: true })
    )
    const f = messagesFetch(base)
    const claude = await (await f("https://gw/v1/chat/completions", call("anthropic/claude-haiku-5.5"))).json()
    expect(base.mock.calls[0][0]).toBe("https://gw/v1/messages")
    expect(claude.choices[0].message.content).toBe("yo")
    // Never without streaming: the gateway kills such a request at about 30 s.
    expect(JSON.parse(base.mock.calls[0][1]!.body as string).stream).toBe(true)
    expect(await (await f("https://gw/v1/chat/completions", call("@cf/qwen/x"))).json()).toEqual({ passthrough: true })
    process.env.AI_MESSAGES_API = "off"
    expect(usesMessagesApi("anthropic/claude-haiku-5.5")).toBe(false)
  })

  it("puts a streamed reply back together for a caller that wants it whole", async () => {
    const f = messagesFetch(async () =>
      sse(
        START,
        '{"type":"content_block_start","index":0,"content_block":{"type":"thinking"}}',
        '{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hm"}}',
        '{"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"t1","name":"write_file"}}',
        '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":"}}',
        '{"type":"ping"}',
        '{"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"\\"a.tsx\\"}"}}',
        '{"type":"message_delta","delta":{"stop_reason":"tool_use"},"usage":{"output_tokens":9,"cost":0.5}}',
        '{"type":"message_stop"}'
      )
    )
    const reply = await (await f("https://gw/v1/chat/completions", call("anthropic/claude-haiku-5.5"))).json()
    expect(reply.choices[0]).toMatchObject({ finish_reason: "tool_calls", message: { content: null, tool_calls: [{ id: "t1", function: { name: "write_file", arguments: '{"path":"a.tsx"}' } }] } })
    expect(reply.usage).toMatchObject({ prompt_tokens: 7, completion_tokens: 9, cost: 0.5 })
  })

  it("answers 502, which is retried, when the stream reports an error or stops early", async () => {
    for (const events of [[START, '{"type":"error","error":{"message":"Overloaded"}}'], [START]]) {
      const res = await messagesFetch(async () => sse(...events))("https://gw/v1/chat/completions", call("anthropic/claude-haiku-5.5"))
      expect(res.status).toBe(502)
      expect((await res.json()).error.message).toMatch(/Overloaded|stopped before/)
    }
  })

  it("passes an error response through unchanged", async () => {
    const f = messagesFetch(async () => Response.json({ error: { message: "rate limit" } }, { status: 429 }))
    const res = await f("https://gw/v1/chat/completions", call("anthropic/claude-haiku-5.5"))
    expect(res.status).toBe(429)
  })

  it("translates a streamed reply into chat-completions SSE ending in [DONE]", async () => {
    const sse = ['{"type":"message_start","message":{"id":"m","model":"x","usage":{}}}', '{"type":"content_block_start","index":0,"content_block":{"type":"text"}}', '{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}', '{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}', '{"type":"message_stop"}']
      .map((d) => `event: x\ndata: ${d}\n\n`)
      .join("")
    const f = messagesFetch(async () => new Response(sse, { headers: { "content-type": "text/event-stream" } }))
    const text = await (await f("https://gw/v1/chat/completions", call("anthropic/claude-haiku-5.5", true))).text()
    expect(text).toContain('"content":"ok"')
    expect(text.trim().endsWith("data: [DONE]")).toBe(true)
  })
})
