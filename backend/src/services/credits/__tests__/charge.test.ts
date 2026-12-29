import { beforeEach, describe, expect, it, vi } from "vitest"
import { PgDialect } from "drizzle-orm/pg-core"
import type { SQL } from "drizzle-orm"

const costQuery = vi.hoisted(() => vi.fn())
const transaction = vi.hoisted(() => vi.fn())
vi.mock("@/db", async () => {
  const schema = await import("../../../../db/schema")
  return {
    ...schema,
    db: {
      select: (cols: object) => ({
        from: () => ({
          where: (filter: SQL) => ("cost" in cols ? costQuery(filter) : { limit: async () => [{ userId: "u1" }] }),
        }),
      }),
      transaction,
    },
  }
})

const { chargeImage, chargeProjectPhotos, chargeRun } = await import("../credits.service")
const { nothingWaived } = await import("../../usage/context")

const filterSql = () => new PgDialect().sqlToQuery(costQuery.mock.calls[0][0])

beforeEach(() => {
  costQuery.mockReset().mockResolvedValue([{ cost: 2 }])
  transaction.mockReset().mockResolvedValue(8)
})

describe("chargeRun", () => {
  it("charges nothing for a run whose work failed", async () => {
    expect(await chargeRun("r1", "p1", { ...nothingWaived(), all: true })).toBe(0)
    expect(costQuery).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
  })

  it("leaves a failed screen's calls out of the cost, keeping the calls that belong to no screen", async () => {
    expect(await chargeRun("r1", "p1", { ...nothingWaived(), screens: new Set(["entry-list"]) })).toBe(8)
    const { sql, params } = filterSql()
    expect(sql).toContain('"llm_usage"."screen_id" is null')
    expect(sql).toContain('"llm_usage"."screen_id" not in')
    expect(params).toContain("entry-list")
  })

  it("counts every screen when nothing failed", async () => {
    await chargeRun("r1", "p1", nothingWaived())
    expect(filterSql().sql).not.toContain("screen_id")
  })

  it("doesn't bill an edit for our instructions having left the prompt cache, and still records the real cost", async () => {
    const rows: { amount: number; costInr: number }[] = []
    transaction.mockImplementation(async (fn: (tx: object) => Promise<unknown>) =>
      fn({
        insert: () => ({ values: (v: (typeof rows)[number]) => (rows.push(v), { onConflictDoNothing: () => ({ returning: async () => [{ id: 1 }] }) }) }),
        update: () => ({ set: () => ({ where: async () => {} }) }),
      }),
    )
    // The real "remove the back button" edit of 2026-12-29, which cost 4 credits.
    costQuery.mockResolvedValue([{ cost: 0.926 }])
    expect(await chargeRun("r1", "p1", { ...nothingWaived(), uncachedInr: 0.477, edited: true })).toBe(2)
    expect(await chargeRun("r1", "p1", { ...nothingWaived(), uncachedInr: 0.477 })).toBe(4)
    expect(rows).toMatchObject([{ amount: -2, costInr: 0.926 }, { amount: -4, costInr: 0.926 }])
  })
})

describe("photo charges", () => {
  // Runs the transaction against a fake: `photos` are the delivered, uncharged jobs the claim returns.
  const run = (photos: { costInr: number | null }[] = []) => {
    const rows: unknown[] = []
    const claimed: unknown[] = []
    transaction.mockImplementation(async (fn: (tx: object) => Promise<unknown>) =>
      fn({
        insert: () => ({ values: (v: unknown) => void rows.push(v) }),
        update: () => ({
          set: (v: unknown) => ({
            where: () =>
              Object.assign(Promise.resolve(undefined), {
                returning: async () => (claimed.push(v), photos),
              }),
          }),
        }),
      }),
    )
    return { rows, claimed }
  }

  it("charges the project's owner one credit per delivered photo, in one entry with what they cost us", async () => {
    const { rows, claimed } = run([{ costInr: 0.65 }, { costInr: 0.65 }, { costInr: null }])
    expect(await chargeProjectPhotos("p1")).toBe(3)
    expect(claimed).toHaveLength(1)
    expect(rows).toEqual([{ userId: "u1", amount: -3, kind: "images", projectId: "p1", costInr: 1.3 }])
  })

  it("leaves the cost empty when no photo's price is known", async () => {
    const { rows } = run([{ costInr: null }])
    await chargeProjectPhotos("p1")
    expect(rows).toEqual([{ userId: "u1", amount: -1, kind: "images", projectId: "p1", costInr: null }])
  })

  it("charges nothing when there is no uncharged photo, so a second pass never charges twice", async () => {
    const { rows } = run([])
    expect(await chargeProjectPhotos("p1")).toBe(0)
    expect(rows).toEqual([])
  })

  it("charges the given user for an image made in the editor, with no project", async () => {
    const { rows } = run()
    expect(await chargeImage("u2", 0.65)).toBe(1)
    expect(rows).toEqual([{ userId: "u2", amount: -1, kind: "images", projectId: null, costInr: 0.65 }])
  })
})
