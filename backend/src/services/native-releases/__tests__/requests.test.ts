import { beforeEach, describe, expect, it, vi } from "vitest"

const { select, update, insert, values, facts } = vi.hoisted(() => ({
  select: vi.fn(),
  update: vi.fn(),
  insert: vi.fn(),
  values: vi.fn(),
  facts: vi.fn(),
}))

vi.mock("@/db", () => ({
  db: {
    select: () => ({ from: () => ({ where: select }) }),
    update: () => ({ set: (v: unknown) => ({ where: () => update(v) }) }),
    insert: () => ({ values: (v: unknown) => ({ onConflictDoNothing: () => (values(v), insert()) }) }),
  },
  nativePackageRequests: { name: "name", requestCount: "request_count" },
}))
vi.mock("../facts", () => ({ packageFacts: facts }))

const { queueNativePackage } = await import("../requests")

const good = { weeklyDownloads: 99_999, publishedAt: "2020-01-01T00:00:00Z", deprecated: false, license: "MIT", hasConfigPlugin: false }

beforeEach(() => {
  vi.clearAllMocks()
  select.mockResolvedValue([])
})

describe("queueNativePackage", () => {
  it("approves a package that passes the gate", async () => {
    facts.mockResolvedValue(good)
    await queueNativePackage("toastify-react-native", "7.0.0")
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ name: "toastify-react-native", status: "approved", reasons: [] }))
  })

  it("leaves a package that fails the gate waiting, with the reasons", async () => {
    facts.mockResolvedValue({ ...good, weeklyDownloads: 3 })
    await queueNativePackage("tiny-native", "1.0.0")
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ status: "pending", reasons: [expect.stringContaining("weekly downloads")] }))
  })

  it("leaves a package waiting when its facts can't be fetched", async () => {
    facts.mockRejectedValue(new Error("offline"))
    await queueNativePackage("x", "1.0.0")
    expect(values).toHaveBeenCalledWith(expect.objectContaining({ status: "pending", reasons: [expect.stringContaining("offline")] }))
  })

  it("only counts a request for a package already queued", async () => {
    select.mockResolvedValue([{ name: "x" }])
    await queueNativePackage("x", "1.0.0")
    expect(update).toHaveBeenCalled()
    expect(facts).not.toHaveBeenCalled()
    expect(values).not.toHaveBeenCalled()
  })
})
