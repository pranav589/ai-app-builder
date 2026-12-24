import { beforeEach, describe, expect, it, vi } from "vitest"

const runAgent = vi.fn()
vi.mock("@openai/agents", () => ({ Agent: class {}, run: (...a: unknown[]) => runAgent(...a) }))
vi.mock("@/lib/agent/config", () => ({ getFastModel: () => "fast" }))

import { parseDesignVerdict, reviewDesign, reviewLook } from "../visual-review"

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

describe("design review", () => {
  const screens = [
    { id: "home", name: "Home", purpose: "Today" },
    { id: "profile", name: "Profile", purpose: "You" },
  ]

  beforeEach(() => {
    runAgent.mockReset()
  })

  it("reads FIX lines for known screens only, once each, and OK as nothing", () => {
    const ids = ["home", "profile"]
    expect(parseDesignVerdict("OK", ids)).toEqual([])
    expect(parseDesignVerdict("FIX home: No focal point; make the streak the largest element.\nFIX nowhere: ignored\nFIX home: again\nfix profile : Crowded cards.", ids)).toEqual([
      { id: "home", problem: "No focal point; make the streak the largest element." },
      { id: "profile", problem: "Crowded cards." },
    ])
  })

  it("sends the screen list and the images, and returns the flagged screens", async () => {
    runAgent.mockResolvedValue({ finalOutput: "FIX profile: Title and body are the same size." })
    const out = await reviewDesign("Habit app", screens, ["AAA", "BBB"])
    expect(out).toEqual([{ id: "profile", problem: "Title and body are the same size." }])
    const content = runAgent.mock.calls[0][1][0].content
    expect(content[0].text).toContain('2. id "profile"')
    expect(content.slice(1).map((c: { image: string }) => c.image)).toEqual(["data:image/png;base64,AAA", "data:image/png;base64,BBB"])
  })

  it("does nothing without screenshots", async () => {
    expect(await reviewDesign("App", screens, [])).toEqual([])
    expect(runAgent).not.toHaveBeenCalled()
  })

  it("treats a model failure as no problems", async () => {
    runAgent.mockImplementation(async () => {
      throw new Error("gateway down")
    })
    expect(await reviewDesign("App", screens, ["AAA"])).toEqual([])
  })
})
