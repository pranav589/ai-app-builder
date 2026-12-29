import { describe, expect, it, vi } from "vitest"

import { creditsForCost } from "../credits.service"

describe("creditsForCost", () => {
  it("charges the cost times the margin, rounded up", () => {
    expect(creditsForCost(5, 3)).toBe(15)
    expect(creditsForCost(5.1, 3)).toBe(16)
  })

  it("charges at least one credit for any real cost, and nothing for none", () => {
    expect(creditsForCost(0.01, 3)).toBe(1)
    expect(creditsForCost(0, 3)).toBe(0)
  })
})

const tx = vi.hoisted(() => ({ owed: 0, ledger: [] as unknown[] }))
const fakeTx = vi.hoisted(() => ({
  update: () => ({
    set: () => ({
      where: () => Object.assign(Promise.resolve(), { returning: async () => [{ owed: tx.owed }] }),
    }),
  }),
  insert: () => ({ values: async (v: unknown) => tx.ledger.push(v) }),
}))

describe("creditShortfall", () => {
  const select = vi.hoisted(() => vi.fn())
  vi.mock("@/db", () => ({
    appAiAccess: { owed: "owed", spentToday: "spent_today", day: "day", projectId: "project_id" },
    creditLedger: {},
    llmUsage: {},
    projects: {},
    users: { credits: "credits", id: "id" },
    db: { select: () => ({ from: () => ({ where: () => ({ limit: select }) }) }), transaction: (fn: (t: unknown) => unknown) => fn(fakeTx) },
  }))

  it("lets a run start when the balance covers its task", async () => {
    const { creditShortfall } = await import("../credits.service")
    select.mockResolvedValueOnce([{ credits: 15 }])
    expect(await creditShortfall("u", "generate")).toBeNull()
  })

  it("asks more for a build than for a chat message", async () => {
    const { creditShortfall } = await import("../credits.service")
    select.mockResolvedValueOnce([{ credits: 10 }]).mockResolvedValueOnce([{ credits: 10 }])
    expect(await creditShortfall("u", "generate")).toEqual({ needed: 15, balance: 10 })
    expect(await creditShortfall("u", "plan")).toBeNull()
  })

  it("holds back the minimum of runs already going, so two builds need twice the balance", async () => {
    const { creditShortfall } = await import("../credits.service")
    select.mockResolvedValueOnce([{ credits: 29 }]).mockResolvedValueOnce([{ credits: 30 }])
    expect(await creditShortfall("u", "generate", ["generate"])).toEqual({ needed: 30, balance: 29 })
    expect(await creditShortfall("u", "generate", ["generate"])).toBeNull()
  })

  it("turns away someone with no credits, or no user row", async () => {
    const { creditShortfall } = await import("../credits.service")
    select.mockResolvedValueOnce([{ credits: -4 }]).mockResolvedValueOnce([])
    expect(await creditShortfall("u", "plan")).toEqual({ needed: 3, balance: -4 })
    expect(await creditShortfall("u", "plan")).toEqual({ needed: 3, balance: 0 })
  })
})

describe("chargeAppAi", () => {
  it("collects fractions of a credit and charges whole ones once they add up", async () => {
    const { chargeAppAi } = await import("../credits.service")
    tx.ledger = []
    tx.owed = 0.4
    expect(await chargeAppAi("p1", "u1", 0.1, "2026-12-27")).toBe(0)
    expect(tx.ledger).toEqual([])
    tx.owed = 2.3
    expect(await chargeAppAi("p1", "u1", 0.1, "2026-12-27")).toBe(2)
    expect(tx.ledger).toEqual([{ userId: "u1", amount: -2, kind: "app_ai", projectId: "p1" }])
  })
})
