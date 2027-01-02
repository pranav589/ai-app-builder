import ts from "typescript"
import { describe, expect, it, vi } from "vitest"
import { callsSource } from "../client/files"

type Stream = (name: string, body: object, onText: (piece: string) => void) => Promise<{ data?: unknown; error?: { code?: string; message: string } }>
const invoke = vi.fn()

/** The app's own module, with a stand-in for its Supabase client. */
function load(): Stream {
  const js = ts.transpileModule(callsSource(""), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const exports = {} as { streamFunction: Stream }
  new Function("exports", "require", js)(exports, () => ({ supabase: { functions: { invoke } }, check: () => null }))
  return exports.streamFunction
}

/** Reads an answer sent as `chunks` of bytes. */
async function read(chunks: Uint8Array[]) {
  const body = new ReadableStream<Uint8Array>({ start: (c) => { chunks.forEach((x) => c.enqueue(x)); c.close() } })
  invoke.mockResolvedValueOnce({ data: new Response(body), error: null })
  const pieces: string[] = []
  return { result: await load()("app-ai", { chat: "coach" }, (p) => pieces.push(p)), pieces }
}
const bytes = (...events: object[]) => new TextEncoder().encode(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(""))

describe("streamFunction", () => {
  it("passes on each piece, wherever the network cuts them, letters and emoji included", async () => {
    const all = bytes({ text: "Très bien " }, { text: "🏃 नमस्ते" }, { done: true })
    for (const size of [1, 7, all.length]) {
      const { result, pieces } = await read(Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size)))
      expect(pieces).toEqual(["Très bien ", "🏃 नमस्ते"])
      expect(result).toEqual({})
    }
    expect(invoke).toHaveBeenLastCalledWith("app-ai", { body: { chat: "coach", stream: true } })
  })

  it("says why an answer broke off, or that the connection did", async () => {
    expect(await read([bytes({ text: "Go " }, { error: "busy", message: "The AI is busy." })])).toEqual({ pieces: ["Go "], result: { error: { code: "busy", message: "The AI is busy." } } })
    expect(await read([bytes({ text: "Go " })])).toEqual({ pieces: ["Go "], result: { error: { message: expect.stringContaining("connection") } } })
  })

  it("takes an answer that came in one go, and a refusal", async () => {
    invoke.mockResolvedValueOnce({ data: { reply: "Go easy." }, error: null })
    expect(await load()("app-ai", {}, () => {})).toEqual({ data: { reply: "Go easy." } })
    invoke.mockResolvedValueOnce({ data: null, error: { context: Response.json({ error: "ai_cap", message: "Tomorrow." }) } })
    expect(await load()("app-ai", {}, () => {})).toEqual({ error: { code: "ai_cap", message: "Tomorrow." } })
  })
})
