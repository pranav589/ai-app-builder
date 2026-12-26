import { describe, expect, it } from "vitest"
import type { DataCollection } from "@app/shared/app-runtime/data-model-types"
import { normalizeQuery, encodeCursor, type NormalizedQuery } from "@app/shared/app-runtime/query"
import { compileQuery, derivedColumns, type Columns } from "../query-sql"

const posts: DataCollection = {
  name: "posts",
  label: "Posts",
  seed: [],
  fields: [
    { name: "text", type: "text" },
    { name: "likes", type: "number" },
    { name: "due", type: "date" },
    { name: "pinned", type: "boolean" },
  ],
}
const columns: Columns = {
  id: { expr: "t.id", date: false },
  ownerId: { expr: "t.owner_id", date: false },
  createdAt: { expr: "t.created_at", date: true },
  updatedAt: { expr: "t.updated_at", date: true },
  text: { expr: 't."text"', date: false },
  likes: { expr: 't."likes"', date: false },
  due: { expr: 't."due"', date: true },
  pinned: { expr: 't."pinned"', date: false },
}
const q = (raw: unknown): NormalizedQuery => {
  const r = normalizeQuery(posts, raw, "me1")
  if ("error" in r) throw new Error(r.error)
  return r.query
}
const compile = (raw: unknown, ownerId?: string) => {
  const params: unknown[] = []
  const scoped = ownerId ? [`t.owner_id = $${params.push(ownerId)}`] : []
  return { ...compileQuery(q(raw), columns, params, scoped), params }
}

describe("compileQuery where", () => {
  it("turns each filter into a parameterised condition, never putting a value in the SQL text", () => {
    const c = compile({ where: { pinned: true, likes: { gte: 5 }, text: { contains: "50%_off" }, due: { ne: "2026-11-29T00:00:00Z" } } })
    expect(c.where).toBe(
      `where t."pinned" = $1 and t."likes" >= $2 and t."text" ilike $3 escape '\\' and date_trunc('milliseconds', t."due") is distinct from $4`
    )
    expect(c.params).toEqual([true, 5, "%50\\%\\_off%", "2026-11-29T00:00:00Z"])
    expect(c.where).not.toContain("50")
  })

  it("expands in into one parameter per value, and is-null into a bare test", () => {
    const c = compile({ where: { likes: { in: [1, 2, 3] }, text: { isNull: false } } })
    expect(c.where).toBe('where t."likes" in ($1, $2, $3) and t."text" is not null')
    expect(c.params).toEqual([1, 2, 3])
  })

  it("puts the owner restriction first", () => {
    const c = compile({ where: { pinned: true } }, "u1")
    expect(c.where).toBe('where t.owner_id = $1 and t."pinned" = $2')
    expect(c.params).toEqual(["u1", true])
  })

  it("has no where clause for an unfiltered query", () => {
    expect(compile({}).where).toBe("")
  })

  it("refuses a field the caller has no column for", () => {
    const params: unknown[] = []
    expect(() => compileQuery({ ...q({}), where: [{ field: "ghost", op: "eq", value: 1 }] }, columns, params)).toThrow(/can't be queried/)
  })
})

describe("compileQuery order and limit", () => {
  it("orders newest first by default, nulls last, with id as the tiebreak", () => {
    const c = compile({})
    expect(c.orderBy).toBe(`order by date_trunc('milliseconds', t.created_at) desc nulls last, t.id asc`)
    expect(c.limit).toBe(30)
  })

  it("orders by several keys in their own directions", () => {
    expect(compile({ sort: [{ field: "likes", dir: "desc" }, { field: "due", dir: "asc" }] }).orderBy).toBe(
      `order by t."likes" desc nulls last, date_trunc('milliseconds', t."due") asc nulls last, t.id asc`
    )
  })
})

describe("compileQuery keyset pagination", () => {
  const sort = [{ field: "likes", dir: "desc" as const }]

  it("asks for the rows strictly after the previous page's last row, then its ties by id", () => {
    const c = compile({ sort, cursor: encodeCursor(sort, { id: "r9", likes: 4 }) })
    expect(c.where).toBe('where (((t."likes" < $1 or t."likes" is null)) or (t."likes" = $2 and (t.id > $3)))')
    expect(c.params).toEqual([4, 4, "r9"])
  })

  it("after a null value only the null rows with a later id remain", () => {
    const c = compile({ sort, cursor: encodeCursor(sort, { id: "r9", likes: null }) })
    expect(c.where).toBe('where ((false) or (t."likes" is null and (t.id > $1)))')
    expect(c.params).toEqual(["r9"])
  })

  it("handles an ascending key and a second key", () => {
    const two = [{ field: "likes", dir: "asc" as const }, { field: "due", dir: "desc" as const }]
    const c = compile({ sort: two, cursor: encodeCursor(two, { id: "r1", likes: 2, due: "2026-11-29T10:00:00.000Z" }) })
    expect(c.where).toContain('t."likes" > $1')
    expect(c.where).toContain(`date_trunc('milliseconds', t."due") < $`)
    expect(c.params[0]).toBe(2)
    expect(c.params.at(-1)).toBe("r1")
  })
})

describe("derivedColumns", () => {
  const collection: DataCollection = { ...posts, name: "posts", derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } }
  const tableOf = (c: string) => `app_c_${c}`
  const columnOf = (c: string, f: string) => (c === "likes" && f === "post" ? "post" : undefined)

  it("counts the children, and asks whether the viewer made one, as a parameter", () => {
    expect(derivedColumns(collection, tableOf, columnOf, "$1")).toEqual([
      '(select count(*) from app_c_likes d where d."post" = t.id)::int as "_d_likeCount"',
      'exists(select 1 from app_c_likes d where d."post" = t.id and d.owner_id = $1) as "_d_liked"',
    ])
  })

  it("answers false for a per-user flag when nobody is signed in", () => {
    expect(derivedColumns(collection, tableOf, columnOf, null)[1]).toBe('false as "_d_liked"')
  })

  it("skips a derived field whose source column isn't stored", () => {
    expect(derivedColumns({ ...collection, derived: { n: { count: "likes.ghost" } } }, tableOf, columnOf, null)).toEqual([])
  })
})
