import { beforeEach, describe, expect, it, vi } from "vitest"

const runAgent = vi.fn()
vi.mock("@openai/agents", () => ({ Agent: class {}, run: (...a: unknown[]) => runAgent(...a) }))
vi.mock("@/lib/agent/config", () => ({ getFastModel: () => "fast" }))

import { reviewLook } from "../visual-review"

describe("reviewLook", () => {
  beforeEach(() => {
    runAgent.mockReset()
  })

  it("sends the request and every screenshot as images", async () => {
    runAgent.mockResolvedValue({ finalOutput: "OK" })
    await reviewLook("square corners", ["AAA", "BBB"])
    const input = runAgent.mock.calls[0][1][0].content
    expect(input[0]).toMatchObject({ type: "input_text", text: "Request: square corners" })
    expect(input.slice(1).map((c: { image: string }) => c.image)).toEqual(["data:image/png;base64,AAA", "data:image/png;base64,BBB"])
  })

  it("returns the problem when the model says FIX, and null for OK", async () => {
    runAgent.mockResolvedValueOnce({ finalOutput: "FIX: the chips are still round." })
    expect(await reviewLook("square", ["A"])).toBe("the chips are still round.")
    runAgent.mockResolvedValueOnce({ finalOutput: "OK" })
    expect(await reviewLook("square", ["A"])).toBeNull()
  })

  it("does nothing without screenshots", async () => {
    expect(await reviewLook("square", [])).toBeNull()
    expect(runAgent).not.toHaveBeenCalled()
  })

  it("treats a model failure as no verdict", async () => {
    runAgent.mockImplementation(async () => {
      throw new Error("gateway down")
    })
    expect(await reviewLook("square", ["A"])).toBeNull()
  })
})
