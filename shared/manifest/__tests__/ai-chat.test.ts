import ts from "typescript"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NO_BACKEND_FEATURES } from "@app/shared/app-backend/providers"
import { aiClientSource } from "@app/shared/manifest/ai-client"
import { serverSchema } from "@app/shared/manifest/server"

const server = serverSchema.parse({ ai: { tasks: {}, chats: { coach: { label: "Coach", instructions: "You are a friendly running coach.", sample: "Run easy today." } } } })
type Message = { role: string; text: string }
type Chat = { messages: Message[]; send: (text: string) => Promise<void>; isSending: boolean; error?: Error; reset: () => void }
type StreamFunction = (name: string, body: object, onText: (piece: string) => void) => Promise<{ data?: unknown; error?: { code?: string; message: string } }>

/** The app's own lib/ai.ts, on a React just big enough to keep one hook's state; __DEV__ says whether it is a preview. */
function chat(stream: StreamFunction | undefined, dev = true) {
  const js = ts.transpileModule(aiClientSource(server, { ...NO_BACKEND_FEATURES, ai: !!stream }), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  const cells: unknown[] = []
  let at = 0
  const react = {
    useState: (init: unknown) => {
      const i = at++
      if (!(i in cells)) cells[i] = init
      return [cells[i], (v: unknown) => void (cells[i] = typeof v === "function" ? (v as (x: unknown) => unknown)(cells[i]) : v)]
    },
    useRef: (current: unknown) => (cells[at] ??= { current }, cells[at++]),
    useCallback: (fn: unknown) => fn,
  }
  const exports = {} as { useAIChat: (name: string) => Chat }
  new Function("exports", "require", "__DEV__", js)(exports, (name: string) => (name === "react" ? react : { callFunction: vi.fn(), streamFunction: stream }), dev)
  return () => ((at = 0), exports.useAIChat("coach"))
}
const last = (c: Chat) => c.messages.at(-1)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("useAIChat", () => {
  it("writes the reply as it arrives, and is sending until all of it shows", async () => {
    let piece = (_: string) => {}
    let end = () => {}
    const now = chat((_name, _body, onText) => ((piece = onText), new Promise((resolve) => (end = () => resolve({})))))
    void now().send("Hi")
    await vi.advanceTimersByTimeAsync(0)
    expect(now()).toMatchObject({ messages: [{ role: "user", text: "Hi" }], isSending: true })
    piece(" Run ")
    await vi.advanceTimersByTimeAsync(200)
    expect(last(now())).toEqual({ role: "assistant", text: "Run " })
    piece("easy, then rest. ".repeat(20))
    end()
    await vi.advanceTimersByTimeAsync(80)
    const partly = last(now())!.text.length
    expect(partly).toBeGreaterThan(4)
    expect(partly).toBeLessThan(300)
    expect(now().isSending).toBe(true)
    await vi.advanceTimersByTimeAsync(4000)
    expect(last(now())!.text).toHaveLength(4 + 17 * 20)
    expect(now()).toMatchObject({ isSending: false, error: undefined })
    expect(now().messages).toHaveLength(2)
  })

  it("keeps what came when the reply breaks off, with the reason, and never fills in the sample", async () => {
    const now = chat(async (_n, _b, onText) => (onText("Run easy"), { error: { message: "Connection lost." } }))
    void now().send("Hi")
    await vi.advanceTimersByTimeAsync(2000)
    expect(last(now())?.text).toBe("Run easy")
    expect(now().error?.message).toBe("Connection lost.")
    expect(now().isSending).toBe(false)
  })

  it("takes a reply that comes in one go, and says so when there is none", async () => {
    const whole = chat(async () => ({ data: { reply: "Go easy." } }))
    void whole().send("Hi")
    await vi.advanceTimersByTimeAsync(2000)
    expect(last(whole())?.text).toBe("Go easy.")
    const empty = chat(async () => ({}))
    void empty().send("Hi")
    await vi.advanceTimersByTimeAsync(2000)
    expect(empty().error?.message).toContain("didn't answer")
  })

  it("answers with the sample in a preview without AI, but not in a published app", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const missing: StreamFunction = async () => ({ error: { code: "ai_missing", message: "Not set up." } })
    for (const preview of [chat(missing), chat(undefined)]) {
      void preview().send("Hi")
      await vi.advanceTimersByTimeAsync(3000)
      expect(last(preview())?.text).toBe("Run easy today.")
    }
    const published = chat(missing, false)
    void published().send("Hi")
    await vi.advanceTimersByTimeAsync(3000)
    expect(published().error?.message).toBe("Not set up.")
  })

  it("forgets a reply still on its way when the conversation starts over", async () => {
    let end = () => {}
    const now = chat((_n, _b, onText) => new Promise((resolve) => (end = () => (onText("Late"), resolve({})))))
    void now().send("Hi")
    await vi.advanceTimersByTimeAsync(0)
    now().reset()
    end()
    await vi.advanceTimersByTimeAsync(2000)
    expect(now()).toMatchObject({ messages: [], isSending: false, error: undefined })
  })
})
