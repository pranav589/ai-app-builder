import { afterEach, describe, expect, it, vi } from "vitest"

import { noteSpan, traceAgent, traceInBatch, traceSpan, traceSync, traceTurn } from "../context"
import { stampQueued, traceFetch } from "../fetch"
import { traceGate } from "../gate"
import { maskContent } from "../mask"
import { parseCall } from "../parse"
import { enqueue, flushTraces, MAX_QUEUE_BYTES, queueStats, startQueue, stopQueue, type ModelCall, type TraceEntry } from "../queue"

afterEach(stopQueue)

function collect() {
  const written: TraceEntry[] = []
  startQueue(async (entries) => void written.push(...entries))
  return written
}
/** The last record of each span, as the database would keep it. */
const byName = (entries: TraceEntry[]) => Object.fromEntries(entries.map((e) => [e.span.name, e.span]))
const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n"

describe("spans", () => {
  it("nest under their turn, each parallel branch under its own parent", async () => {
    const written = collect()
    await traceTurn("p1", { name: "message", turnId: "run-1", input: "hi" }, () =>
      Promise.all(["a", "b"].map((id) => traceSpan("screen", id, () => traceSpan("check", `${id}-tsc`, async () => id))))
    )
    await flushTraces()
    const spans = byName(written)
    expect(spans.message).toMatchObject({ id: "run-1", turnId: "run-1", parentId: null, status: "ok", input: "hi" })
    expect(spans.a.parentId).toBe("run-1")
    expect(spans["a-tsc"].parentId).toBe(spans.a.id)
    expect(spans["b-tsc"].parentId).toBe(spans.b.id)
  })

  it("records a failure and lets it through", async () => {
    const written = collect()
    await expect(traceTurn("p1", { name: "repair" }, () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
    await flushTraces()
    expect(byName(written).repair).toMatchObject({ status: "error", error: "boom" })
  })

  it("just runs the work when the writer was never started", async () => {
    await expect(traceTurn("p1", { name: "message" }, () => traceSpan("step", "router", async () => 7))).resolves.toBe(7)
    expect(queueStats().waiting).toBe(0)
  })
})

describe("steps that aren't model calls", () => {
  it("a gate is recorded with its files, findings, parts and wait", async () => {
    const written = collect()
    const problem = { gate: "render" as const, code: "crash", severity: "error" as const, message: "Home crashed" }
    const result = { gate: "render" as const, ok: false, ms: 12.4, diagnostics: [problem], steps: [{ name: "mount app/index.tsx", startedAt: 5, ms: 9, problems: 1 }] }
    await traceTurn("p1", { name: "message" }, () =>
      traceGate("render", ["app/index.tsx"], async () => {
        noteSpan({ queueMs: 40 })
        return result
      })
    )
    await flushTraces()
    const spans = byName(written)
    expect(spans.render).toMatchObject({ kind: "check", status: "error", error: "Home crashed", queueMs: 40, input: { files: ["app/index.tsx"] }, output: [problem], attrs: { workMs: 12 } })
    expect(spans["mount app/index.tsx"]).toMatchObject({ parentId: spans.render.id, durationMs: 9, status: "error" })
  })

  it("a gate gives back its result outside a turn too", async () => {
    const result = { gate: "parse" as const, ok: true, ms: 1, diagnostics: [] }
    await expect(traceGate("parse", undefined, () => result)).resolves.toBe(result)
  })

  it("synchronous work lands under the running span", async () => {
    const written = collect()
    await traceTurn("p1", { name: "message", turnId: "t" }, async () => expect(traceSync("compile app", () => 3)).toBe(3))
    await flushTraces()
    expect(byName(written)["compile app"]).toMatchObject({ parentId: "t", status: "ok" })
  })

  it("work that arrives in pieces shares one turn", async () => {
    const written = collect()
    const batch = { projectId: "p1", turnId: "b", name: "photos", startedAt: Date.now() }
    await traceInBatch(batch, "image", "photo 1", "a cake", async (span) => span.set({ costInr: 0.5 }))
    await expect(traceInBatch(batch, "image", "photo 2", "a cat", () => Promise.reject(new Error("no")))).rejects.toThrow("no")
    await flushTraces()
    const spans = byName(written)
    expect(spans.photos).toMatchObject({ id: "b", kind: "turn", parentId: null, status: "ok" })
    expect(spans["photo 1"]).toMatchObject({ parentId: "b", costInr: 0.5, input: "a cake" })
    expect(spans["photo 2"]).toMatchObject({ parentId: "b", status: "error" })
  })
})

describe("traceFetch", () => {
  const request = JSON.stringify({ model: "m", stream: true, messages: [{ role: "user", content: "hello" }] })
  const reply = sse({ choices: [{ delta: { content: "hi" } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, { choices: [], usage: { prompt_tokens: 3, completion_tokens: 1 } })

  it("passes the reply through unchanged and records the call under the agent that made it", async () => {
    const written = collect()
    const fetch = stampQueued(traceFetch(async () => new Response(reply)))
    const text = await traceTurn("p1", { name: "message", turnId: "t" }, () => traceAgent("Planner", async () => (await fetch("u", { method: "POST", body: request })).text()))
    expect(text).toBe(reply)
    await flushTraces()
    const call = written.find((e) => e.type === "model")!.span as ModelCall
    expect(call).toMatchObject({ name: "Planner", parentId: "t", status: "ok", request })
    expect(call.firstTokenMs).toBeGreaterThanOrEqual(0)
    expect(parseCall(call.request, call.reply)).toMatchObject({ text: "hi", finishReason: "stop", usage: { prompt_tokens: 3 } })
  })

  it("records a call that never got a reply, and throws what the fetch threw", async () => {
    const written = collect()
    const fetch = traceFetch(async () => Promise.reject(new Error("ECONNRESET")))
    await expect(traceTurn("p1", { name: "message" }, () => fetch("u", { method: "POST", body: request }))).rejects.toThrow("ECONNRESET")
    await flushTraces()
    expect(written.find((e) => e.type === "model")!.span).toMatchObject({ status: "error", error: "ECONNRESET" })
  })

  it("leaves a call outside any turn (a generated app's AI) alone", async () => {
    const written = collect()
    const res = new Response("x")
    await expect(traceFetch(async () => res)("u", { method: "POST", body: request })).resolves.toBe(res)
    await flushTraces()
    expect(written).toEqual([])
  })
})

describe("parseCall", () => {
  it("rebuilds streamed tool calls, taking a repeated name once", () => {
    const bytes = new TextEncoder().encode(
      sse(
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "write_file", arguments: '{"path":' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { name: "write_file", arguments: '"a.ts"}' } }] } }] }
      )
    )
    expect(parseCall(JSON.stringify({ stream: true }), [bytes]).toolCalls).toEqual([{ name: "write_file", arguments: '{"path":"a.ts"}' }])
  })

  it("reads a plain reply and a plain error", () => {
    const of = (body: object) => parseCall("{}", [new TextEncoder().encode(JSON.stringify(body))])
    expect(of({ choices: [{ message: { content: "yes" }, finish_reason: "stop" }] }).text).toBe("yes")
    expect(of({ error: { message: "rate limited" } }).error).toBe("rate limited")
  })
})

describe("queue", () => {
  const entry = (name: string, size = 0): TraceEntry => ({ type: "span", span: { id: name, projectId: "p", turnId: "t", parentId: null, kind: "step", name, status: "ok", startedAt: 0, input: "x".repeat(size) } })

  it("drops the oldest when what is waiting gets too big", () => {
    startQueue(async () => {})
    for (let i = 0; i < 6; i++) enqueue(entry(`${i}`, MAX_QUEUE_BYTES / 5))
    expect(queueStats().dropped).toBeGreaterThan(0)
    expect(queueStats().bytes).toBeLessThanOrEqual(MAX_QUEUE_BYTES)
  })

  it("counts what objects hold, and survives one that contains itself", () => {
    startQueue(async () => {})
    const loop: Record<string, unknown> = { text: "x".repeat(5_000) }
    loop.self = loop
    enqueue({ ...entry("a"), span: { ...entry("a").span, output: loop } } as TraceEntry)
    expect(queueStats().bytes).toBeGreaterThan(5_000)
  })

  it("tries a failed batch once more, then gives it up without throwing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const write = vi.fn().mockRejectedValue(new Error("database down"))
    startQueue(write)
    enqueue(entry("a"))
    await flushTraces()
    await flushTraces()
    await flushTraces()
    expect(write).toHaveBeenCalledTimes(2)
    expect(queueStats()).toMatchObject({ waiting: 0, dropped: 1 })
  })
})

describe("maskContent", () => {
  it("hides keys and screenshots, keeps the rest", () => {
    const out = maskContent(`use sk-ant-api03-abcdefghijklmnopqrstuv and Bearer abcdefghijklmnopqrstuvwxyz, data:image/png;base64,${"A".repeat(4000)} done`)
    expect(out).toBe("use [masked] and Bearer [masked], [image, 3 KB] done")
  })
})
