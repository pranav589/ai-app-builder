import { describe, expect, it, vi } from "vitest"

const insert = vi.hoisted(() => vi.fn())
vi.mock("@/db", () => ({ db: { insert }, llmUsage: {} }))

import { currentUsageContext, withUsageContext } from "../context"
import { rawUsageOf, recordModelCall, uncachedInstructionsInr, usageRow } from "../record"

describe("usage context", () => {
  it("layers a step over the run and gives parallel callers their own screen", async () => {
    const seen: Array<ReturnType<typeof currentUsageContext>> = []
    await withUsageContext({ runId: "r1", projectId: "p1" }, () =>
      Promise.all(
        ["a", "b"].map((screenId) =>
          withUsageContext({ step: "screen", screenId }, async () => {
            await new Promise((r) => setTimeout(r, screenId === "a" ? 5 : 1))
            seen.push(currentUsageContext())
          })
        )
      )
    )
    expect(seen).toContainEqual({ runId: "r1", projectId: "p1", step: "screen", screenId: "a" })
    expect(seen).toContainEqual({ runId: "r1", projectId: "p1", step: "screen", screenId: "b" })
    expect(currentUsageContext()).toEqual({})
  })
})

describe("usageRow", () => {
  it("maps the gateway's usage, including cached and reasoning tokens and cost", () => {
    const row = withUsageContext({ runId: "r1", projectId: "p1", step: "shell" }, () =>
      usageRow(
        { prompt_tokens: 100, completion_tokens: 40, prompt_tokens_details: { cached_tokens: 30 }, completion_tokens_details: { reasoning_tokens: 12 }, cost: 0.5, cost_details: { prompt_cost_inr: 0.2, completion_cost_inr: 0.3 } },
        { agent: "Shell", model: "m", ms: 1234.6 }
      )
    )
    expect(row).toMatchObject({ runId: "r1", projectId: "p1", step: "shell", agent: "Shell", model: "m", inputTokens: 100, outputTokens: 40, cachedTokens: 30, reasoningTokens: 12, costInr: 0.5, promptCostInr: 0.2, completionCostInr: 0.3, ms: 1235 })
  })

  it("marks a repair call so it is never billed", () => {
    const row = withUsageContext({ runId: "r1", repair: true }, () => usageRow({ prompt_tokens: 1, completion_tokens: 1 }, { agent: "a", model: "m" }))
    expect(row.isRepair).toBe(true)
    expect(usageRow({ prompt_tokens: 1, completion_tokens: 1 }, { agent: "a", model: "m" }).isRepair).toBe(false)
  })

  it("leaves cost null when the gateway sends none", () => {
    expect(usageRow({ prompt_tokens: 1, completion_tokens: 1 }, { agent: "a", model: "m" })).toMatchObject({ costInr: null, promptCostInr: null, completionCostInr: null, ms: null, cachedTokens: 0 })
  })
})

describe("recordModelCall", () => {
  it("does nothing without usage, and never throws when the insert fails", async () => {
    const agent = { name: "A", model: "m", instructions: "x", tools: [] } as never
    recordModelCall(agent, undefined, 1)
    expect(insert).not.toHaveBeenCalled()

    const values = vi.fn(() => Promise.reject(new Error("db down")))
    insert.mockReturnValue({ values })
    vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(() => recordModelCall(agent, { prompt_tokens: 1 }, 1)).not.toThrow()
    await new Promise((r) => setTimeout(r, 0))
    expect(values).toHaveBeenCalledOnce()
  })
})

describe("rawUsageOf", () => {
  it("reads the usage off the last raw response", () => {
    expect(rawUsageOf({ rawResponses: [{ providerData: { usage: { cost: 1 } } }] })?.cost).toBe(1)
    expect(rawUsageOf({ rawResponses: [] })).toBeUndefined()
  })
})

describe("uncachedInstructionsInr", () => {
  // As long as the coder's real instructions, with the usage of two real edits.
  const coder = { instructions: "x".repeat(100_550), tools: [] } as never
  const call = (prompt: number, cached: number, inr: number) => uncachedInstructionsInr(coder, { prompt_tokens: prompt, prompt_tokens_details: { cached_tokens: cached }, cost_details: { prompt_cost_inr: inr } })

  it("is the difference between storing the instructions and reading them back, when none were cached", () => {
    expect(call(60_309, 0, 0.814)).toBeCloseTo(0.446, 2)
  })

  it("is nothing when they were cached, when the price is unknown, or for the app's own part of the prompt", () => {
    expect(call(64_410, 36_059, 0.422)).toBe(0)
    expect(call(69_481, 67_182, 0.104)).toBe(0)
    expect(uncachedInstructionsInr(coder, { prompt_tokens: 60_309 })).toBe(0)
  })

  it("never gives back more than the prompt cost", () => {
    expect(call(1_000, 0, 0.0135)).toBeLessThan(0.0135)
  })
})
