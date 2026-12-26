import { beforeEach, describe, expect, it, vi } from "vitest"

// The SQL the data API sends for owner-scoped calls, checked against a fake driver (no database here).
const h = vi.hoisted(() => {
  const unsafe = vi.fn()
  const sql = Object.assign(vi.fn(), { unsafe, json: (v: unknown) => v, end: vi.fn(async () => {}) })
  return { unsafe, sql }
})
vi.mock("postgres", () => ({ default: vi.fn(() => h.sql) }))

import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { AppBackendError } from "../../contract"
import { dataApi } from "../data"

const env = { DATABASE_URL: "postgres://fake" }
const model: DataModel = {
  collections: [{ name: "posts", label: "Posts", fields: [{ name: "text", type: "text" }], seed: [] }],
  settings: {},
  user: { name: "A", email: "a@b.c" },
  hash: "h",
}
const row = { id: "r1", created_at: "2026-11-29T10:00:00.000Z", updated_at: null, owner_id: "ua", text: "hi", extra: {} }
const api = (project: string) => dataApi(project, env, model)
const lastQuery = () => h.unsafe.mock.calls.at(-1) as [string, unknown[]]
const undefinedColumn = Object.assign(new Error('column "owner_id" does not exist'), { code: "42703" })

beforeEach(() => {
  h.unsafe.mockReset()
})

describe("dataApi owner scope", () => {
  it("returns ownerId on every record, null for a row nobody owns", async () => {
    h.unsafe.mockResolvedValueOnce([row, { ...row, id: "r2", owner_id: null }])
    const rows = await api("p1").list("posts")
    expect(rows.map((r) => r.ownerId)).toEqual(["ua", null])
  })

  it("lists only the owner's rows when scoped, and everything when not", async () => {
    h.unsafe.mockResolvedValue([row])
    await api("p2").list("posts", { ownerId: "ua" })
    expect(lastQuery()[0]).toContain("where t.owner_id = $1")
    expect(lastQuery()[1]).toEqual(["ua"])
    await api("p2").list("posts")
    expect(lastQuery()[0]).not.toContain("owner_id")
  })

  it("stamps the owner on insert and never takes it from the values", async () => {
    h.unsafe.mockResolvedValueOnce([row])
    await api("p3").insert("posts", { text: "hi", ownerId: "attacker" }, "ua")
    const [query, params] = lastQuery()
    expect(query).toContain('"text", owner_id, extra')
    expect(params).toContain("ua")
    expect(JSON.stringify(params)).not.toContain("attacker")
  })

  it("does not write an owner column when no owner is given", async () => {
    h.unsafe.mockResolvedValueOnce([row])
    await api("p4").insert("posts", { text: "hi" })
    expect(lastQuery()[0]).not.toContain("owner_id")
  })

  it("updates in one statement that also checks the owner, and answers 404 when it matches nothing", async () => {
    h.unsafe.mockResolvedValueOnce([])
    await expect(api("p5").update("posts", "r1", { text: "x" }, { ownerId: "ub" })).rejects.toMatchObject({ status: 404 })
    const [query, params] = lastQuery()
    expect(query).toMatch(/where id = \$1 and owner_id = \$\d+ returning/)
    expect(params.at(-1)).toBe("ub")
  })

  it("deletes with the owner check, and answers 404 instead of silently doing nothing", async () => {
    h.unsafe.mockResolvedValueOnce([])
    await expect(api("p6").remove("posts", "r1", { ownerId: "ub" })).rejects.toBeInstanceOf(AppBackendError)
    expect(lastQuery()[0]).toContain("where id = $1 and owner_id = $2")
    h.unsafe.mockResolvedValueOnce([{ id: "r1" }])
    await expect(api("p6").remove("posts", "r1", { ownerId: "ua" })).resolves.toBeUndefined()
  })

  it("narrows members-only calls to the caller's groups, or to what they created", async () => {
    h.unsafe.mockResolvedValue([row])
    await api("p9").list("posts", { within: { field: "id", ids: ["g1", 'q"x'], creator: "ua" } })
    expect(lastQuery()[0]).toContain("where (t.id = any($1::text[]) or t.owner_id = $2)")
    expect(lastQuery()[1]).toEqual(['{"g1","q\\"x"}', "ua"])
    h.unsafe.mockResolvedValueOnce([])
    await expect(api("p9").remove("posts", "r1", { within: { field: "text", ids: ["g1"] } })).rejects.toMatchObject({ status: 404 })
    expect(lastQuery()[0]).toContain('where id = $1 and "text" = any($2::text[]) returning id')
    await api("p9").list("posts", { within: { field: "ghost", ids: ["g1"] } })
    expect(lastQuery()[0]).toContain("where false")
  })

  it("still lets an unscoped delete of a missing row pass, as before", async () => {
    h.unsafe.mockResolvedValueOnce([])
    await expect(api("p7").remove("posts", "gone")).resolves.toBeUndefined()
  })

  it("adds the owner column to a table made before owner tracking, then retries the call", async () => {
    h.unsafe
      .mockRejectedValueOnce(undefinedColumn) // the scoped list
      .mockResolvedValue([]) // the repair DDL and the retried list
    await api("p8").list("posts", { ownerId: "ua" })
    const queries = h.unsafe.mock.calls.map((c) => String(c[0]))
    expect(queries.some((q) => q.includes("add column if not exists owner_id"))).toBe(true)
    expect(queries.at(-1)).toContain("where t.owner_id = $1")
  })
})
