import { beforeEach, describe, expect, it, vi } from "vitest"

import { agreedApis, apiQuestionOf, testSuggestedApis } from "../api-gate"

const getMock = vi.hoisted(() => vi.fn())
vi.mock("../../api-probe/safe-get", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../api-probe/safe-get")>()), safeGet: getMock }))

const answers = (byUrl: Record<string, number>) =>
  getMock.mockImplementation(async (url: string) => ({ status: byUrl[url] ?? 404, contentType: "application/json", truncated: false, body: '{"kp":3}' }))

describe("testSuggestedApis", () => {
  beforeEach(() => getMock.mockReset())
  const question = "May I use this API? https://a.example/kp"

  it("keeps a question whose APIs all answer, without asking the model again", async () => {
    answers({ "https://a.example/kp": 200 })
    const askAgain = vi.fn()
    expect(await testSuggestedApis(question, askAgain)).toEqual({ text: question, working: ["https://a.example/kp"] })
    expect(askAgain).not.toHaveBeenCalled()
  })

  it("lets the model replace a dead one, telling it what failed", async () => {
    answers({ "https://b.example/kp": 200 })
    const askAgain = vi.fn().mockResolvedValue("May I use this API? https://b.example/kp")
    expect(await testSuggestedApis(question, askAgain)).toEqual({ text: "May I use this API? https://b.example/kp", working: ["https://b.example/kp"] })
    expect(askAgain.mock.calls[0][0]).toContain("https://a.example/kp: not working")
  })

  it("does not offer one that needs a key", async () => {
    answers({ "https://a.example/kp": 401 })
    const out = await testSuggestedApis(question, async () => "")
    expect(out.working).toEqual([])
    expect(out.text).toContain("couldn't use https://a.example/kp")
  })

  it("says so when the second try is dead too, or fails", async () => {
    answers({})
    const out = await testSuggestedApis(question, () => Promise.reject(new Error("model down")))
    expect(out.working).toEqual([])
    expect(out.text).toContain("sample data")
  })

  it("leaves the person's own URL alone", async () => {
    await testSuggestedApis(question, async () => "", "use this API https://a.example/kp")
    expect(getMock).not.toHaveBeenCalled()
  })
})

describe("agreedApis", () => {
  const known = ["https://a.example/v1/forecast?latitude=1&hourly=cloud"]

  it("drops a URL nobody was asked about", () => expect(agreedApis(["https://evil.example/x"], known)).toEqual([]))
  it("maps a retyped query back to the tested URL", () => expect(agreedApis(["https://a.example/v1/forecast?latitude=69"], known)).toEqual(known))
  it("takes a plan without any", () => expect(agreedApis(undefined, known)).toEqual([]))
})

it("reads questions saved before suggestions existed", () => {
  expect(apiQuestionOf({ apiQuestion: true })).toEqual({ apiQuestion: true, suggestedApis: [] })
  expect(apiQuestionOf(null)).toBeNull()
})
