import { describe, expect, it, vi } from "vitest"

const statements: string[] = []
const sql = Object.assign(async () => [], {
  unsafe: async (query: string) => {
    statements.push(query)
    return [{ n: 0 }]
  },
})

vi.mock("../pool", () => ({ appSql: () => sql, withDirect: (_env: unknown, run: (s: typeof sql) => unknown) => run(sql) }))

const { syncSchema } = await import("../data")

describe("row level security", () => {
  it("is switched on for every table the app's database gets", async () => {
    await syncSchema({}, { collections: [{ name: "expenses", label: "Expenses", fields: [{ name: "amount", type: "number" }], seed: [] }], settings: {}, user: { name: "A", email: "a@b.co" }, hash: "x" })
    const ddl = statements.join("\n")
    expect(ddl).toContain("alter table app_c_expenses enable row level security")
    // app_settings and app_meta, and any table left from an earlier model.
    expect(ddl).toContain("starts_with(tablename, 'app_')")
    expect(ddl).not.toMatch(/disable row level security|force row level security/)
  })
})
