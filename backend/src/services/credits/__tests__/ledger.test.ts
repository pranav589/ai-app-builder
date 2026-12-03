import { beforeEach, describe, expect, it, vi } from "vitest"

const limit = vi.hoisted(() => vi.fn())
vi.mock("@/db", async () => {
  const schema = await import("../../../../db/schema")
  const chain = { from: () => chain, leftJoin: () => chain, where: () => chain, orderBy: () => chain, limit }
  return { creditLedger: schema.creditLedger, projects: schema.projects, db: { select: () => chain } }
})

const { listLedger } = await import("../ledger")

const row = (id: number) => ({ id, kind: "usage", amount: -id, projectId: "p1", projectName: "Notes", createdAt: new Date("2026-12-03T10:00:00Z") })

beforeEach(() => limit.mockReset())

describe("listLedger", () => {
  it("returns the entries with ISO dates and no cursor on the last page", async () => {
    limit.mockResolvedValueOnce([row(3), row(2)])
    const page = await listLedger("u1", { limit: 5 })
    expect(page.nextCursor).toBeNull()
    expect(page.entries).toEqual([
      { id: 3, kind: "usage", amount: -3, projectId: "p1", projectName: "Notes", createdAt: "2026-12-03T10:00:00.000Z" },
      { id: 2, kind: "usage", amount: -2, projectId: "p1", projectName: "Notes", createdAt: "2026-12-03T10:00:00.000Z" },
    ])
  })

  it("reads one extra row to know there is more, and hands back the last id shown as the cursor", async () => {
    limit.mockResolvedValueOnce([row(5), row(4), row(3)])
    const page = await listLedger("u1", { limit: 2 })
    expect(limit).toHaveBeenCalledWith(3)
    expect(page.entries.map((e) => e.id)).toEqual([5, 4])
    expect(page.nextCursor).toBe(4)
  })

  it("keeps the page size between 1 and 50", async () => {
    limit.mockResolvedValue([])
    await listLedger("u1", { limit: 9999 })
    expect(limit).toHaveBeenLastCalledWith(51)
    await listLedger("u1", { limit: 0 })
    expect(limit).toHaveBeenLastCalledWith(2)
  })
})
