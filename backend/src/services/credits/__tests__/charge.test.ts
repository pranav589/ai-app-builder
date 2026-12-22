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

const { chargeRun } = await import("../credits.service")

const filterSql = () => new PgDialect().sqlToQuery(costQuery.mock.calls[0][0])

beforeEach(() => {
  costQuery.mockReset().mockResolvedValue([{ cost: 2 }])
  transaction.mockReset().mockResolvedValue(8)
})

describe("chargeRun", () => {
  it("charges nothing for a run whose work failed", async () => {
    expect(await chargeRun("r1", "p1", { all: true, screens: new Set() })).toBe(0)
    expect(costQuery).not.toHaveBeenCalled()
    expect(transaction).not.toHaveBeenCalled()
  })

  it("leaves a failed screen's calls out of the cost, keeping the calls that belong to no screen", async () => {
    expect(await chargeRun("r1", "p1", { all: false, screens: new Set(["entry-list"]) })).toBe(8)
    const { sql, params } = filterSql()
    expect(sql).toContain('"llm_usage"."screen_id" is null')
    expect(sql).toContain('"llm_usage"."screen_id" not in')
    expect(params).toContain("entry-list")
  })

  it("counts every screen when nothing failed", async () => {
    await chargeRun("r1", "p1", { all: false, screens: new Set() })
    expect(filterSql().sql).not.toContain("screen_id")
  })
})
