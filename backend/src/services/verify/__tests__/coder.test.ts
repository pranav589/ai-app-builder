import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const { runAgent } = vi.hoisted(() => ({ runAgent: vi.fn() }))

vi.mock("@openai/agents", async (importActual) => ({ ...(await importActual<typeof import("@openai/agents")>()), run: runAgent }))
vi.mock("@/lib/agent/config", () => ({
  getCoderModel: () => "test-model",
  getStrongModel: () => "strong-model",
  reasoningEffort: () => "low",
  reasoningProviderData: () => ({}),
  toolCallingMode: () => "off",
}))

const { coderAdapter, screenCoderAdapter } = await import("@/lib/verify/coder")
const { ChangeTooLongError, compactNudge } = await import("@/lib/verify/retry")

const ok = { finalOutput: "done", rawResponses: [] }
const cutoff = () => {
  vi.advanceTimersByTime(30_000)
  return Promise.reject(new Error("500 Internal Server Error"))
}
const lastUserText = (call: number) => {
  const input = runAgent.mock.calls[call][1] as { role: string; content: unknown }[]
  return JSON.stringify(input.at(-1))
}

beforeEach(() => {
  vi.useFakeTimers()
  runAgent.mockReset()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => vi.useRealTimers())

describe("which model and prompt a call gets", () => {
  const used = async (call: Promise<unknown>) => {
    await call
    return runAgent.mock.calls.at(-1)![0] as { model: string; instructions: string }
  }
  const turns = [{ role: "user" as const, content: "x" }]

  it("moves to the stronger model only when asked", async () => {
    runAgent.mockResolvedValue(ok)
    expect((await used(coderAdapter(turns))).model).toBe("test-model")
    expect((await used(coderAdapter(turns, undefined, { strong: true }))).model).toBe("strong-model")
    expect((await used(coderAdapter(turns, undefined, { strong: false }))).model).toBe("test-model")
  })

  it("gives a new screen its own prompt", async () => {
    runAgent.mockResolvedValue(ok)
    expect((await used(screenCoderAdapter(turns))).instructions).toContain("writing one new screen")
    expect((await used(coderAdapter(turns))).instructions).toContain("# Changing the data")
  })
})

describe("coderAdapter cutoff handling", () => {
  it("answers a 30s cutoff with a smaller rewrite right away, not the same request after a wait", async () => {
    runAgent.mockImplementationOnce(cutoff).mockResolvedValueOnce(ok)

    const reply = await coderAdapter([{ role: "user", content: "add an expenses screen" }])

    expect(reply.text).toBe("done")
    expect(runAgent).toHaveBeenCalledTimes(2)
    expect(lastUserText(0)).not.toContain("cut off")
    expect(lastUserText(1)).toContain(compactNudge(1).slice(0, 40))
  })

  it("asks once more with thinking off and more room when thinking used up the whole reply", async () => {
    const empty = new Error("Chat Completions response terminated with finish_reason='length' but produced no assistant text, tool call, or refusal.")
    runAgent.mockRejectedValueOnce(empty).mockResolvedValueOnce(ok)
    expect((await screenCoderAdapter([{ role: "user", content: "the game screen" }])).text).toBe("done")
    expect(runAgent).toHaveBeenCalledTimes(2)
    expect(runAgent.mock.calls[1][0].modelSettings).toMatchObject({ maxTokens: 18_000, reasoning: { effort: "none" } })
    expect(lastUserText(1)).toBe(lastUserText(0))
  })

  it("throws away a reply that was cut short, whose finished files are only half the change", async () => {
    const full = { finalOutput: "half", rawResponses: [{ providerData: { choices: [{ finish_reason: "length" }] } }] }
    runAgent.mockResolvedValueOnce(full).mockResolvedValueOnce(ok)
    expect((await coderAdapter([{ role: "user", content: "restyle every screen" }])).text).toBe("done")
    expect(lastUserText(1)).toContain("12,000 tokens")

    runAgent.mockResolvedValue(full)
    const result = coderAdapter([{ role: "user", content: "x" }]).catch((e: Error) => e)
    expect(await result).toBeInstanceOf(ChangeTooLongError)
    // 2 for the first change, then 1 original + 2 smaller rewrites, and no plain retry of a request known to be too long.
    expect(runAgent).toHaveBeenCalledTimes(5)
  })

  it("asks for a smaller budget the second time", () => {
    expect(compactNudge(1)).toContain("3,500 tokens")
    expect(compactNudge(2)).toContain("2,000 tokens")
  })

  it("makes at most two smaller rewrites before treating the failure like any other", async () => {
    runAgent.mockImplementation(cutoff)
    const result = coderAdapter([{ role: "user", content: "x" }]).catch((e: Error) => e)
    await vi.runAllTimersAsync()
    expect(await result).toBeInstanceOf(Error)
    // 1 original + 2 compact + 3 plain retries before the gateway backoff gives up.
    expect(runAgent.mock.calls.slice(1, 3).every((_, i) => lastUserText(i + 1).includes("cut off"))).toBe(true)
    expect(lastUserText(3)).toContain("cut off")
  })

  it("leaves a quick failure on the usual retry path with the request unchanged", async () => {
    runAgent.mockRejectedValueOnce(new Error("500 Internal Server Error")).mockResolvedValueOnce(ok)
    const result = coderAdapter([{ role: "user", content: "x" }])
    await vi.runAllTimersAsync()
    await result
    expect(lastUserText(1)).not.toContain("cut off")
  })
})
