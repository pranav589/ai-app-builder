import { describe, expect, it } from "vitest"

import type { DataCollection } from "../data-model-types"
import { encodeCursor, normalizeQuery, QUERY_LIMITS, type NormalizedQuery, type QueryError } from "../query"

const posts: DataCollection = {
  name: "posts",
  label: "Posts",
  seed: [],
  fields: [
    { name: "text", type: "text" },
    { name: "kind", type: "enum", options: ["a", "b"] },
    { name: "likes", type: "number" },
    { name: "pinned", type: "boolean" },
    { name: "due", type: "date" },
    { name: "author", type: "relation", to: "profiles" },
  ],
}

const ok = (raw: unknown, me?: string): NormalizedQuery => {
  const r = normalizeQuery(posts, raw, me)
  if ("error" in r) throw new Error(r.error)
  return r.query
}
const fails = (raw: unknown, me?: string): QueryError => {
  const r = normalizeQuery(posts, raw, me)
  if (!("error" in r)) throw new Error("expected an error")
  return r
}

describe("normalizeQuery defaults", () => {
  it("answers newest first, 30 at a time, with no filters", () => {
    expect(ok({})).toEqual({ where: [], sort: [{ field: "createdAt", dir: "desc" }], limit: 30, expand: [] })
    expect(ok(null).limit).toBe(30)
  })
})

describe("normalizeQuery where", () => {
  it("reads a bare value as equals and an object as operators", () => {
    expect(ok({ where: { pinned: true, likes: { gte: 5, lt: 10 } } }).where).toEqual([
      { field: "pinned", op: "eq", value: true },
      { field: "likes", op: "gte", value: 5 },
      { field: "likes", op: "lt", value: 10 },
    ])
  })

  it("filters by the fields the server adds as well as declared ones", () => {
    expect(ok({ where: { author: "u1", ownerId: "u2", createdAt: { gt: "2026-01-01T00:00:00Z" } } }).where).toHaveLength(3)
  })

  it("turns equals-null into is-null, which a comparison would never match", () => {
    expect(ok({ where: { author: null } }).where).toEqual([{ field: "author", op: "isNull", value: true }])
    expect(ok({ where: { author: { ne: null } } }).where).toEqual([{ field: "author", op: "isNull", value: false }])
  })

  it("supports in, contains and isNull where the field's type allows them", () => {
    expect(ok({ where: { kind: { in: ["a", "b"] }, text: { contains: "hi" }, due: { isNull: true } } }).where).toHaveLength(3)
  })

  it.each([
    [{ nope: 1 }, "not a field"],
    [{ pinned: { gt: 1 } }, "doesn't support"],
    [{ kind: { contains: "a" } }, "doesn't support"],
    [{ likes: "five" }, "takes numbers"],
    [{ pinned: "yes" }, "true or false"],
    [{ due: "tomorrow" }, "ISO date"],
    [{ kind: { in: [] } }, "list of 1 to"],
    [{ likes: { regex: 1 } }, "doesn't support"],
    [{ text: { contains: "x".repeat(QUERY_LIMITS.maxText + 1) } }, "at most"],
  ])("rejects %j", (where, message) => {
    const e = fails({ where })
    expect(e.status).toBe(400)
    expect(e.error).toContain(message)
  })

  it("allows at most six filters", () => {
    const where = { likes: { gt: 1, gte: 1, lt: 9, lte: 9, ne: 3, eq: 4, in: [1] } }
    expect(fails({ where }).error).toContain("At most")
  })

  it("lets ownerId take $me, resolved to the signed-in user, and asks anonymous callers to sign in", () => {
    expect(ok({ where: { ownerId: "$me" } }, "u7").where).toEqual([{ field: "ownerId", op: "eq", value: "u7" }])
    expect(ok({ where: { ownerId: { in: ["$me", "u2"] } } }, "u7").where[0].value).toEqual(["u7", "u2"])
    expect(fails({ where: { ownerId: "$me" } })).toEqual({ error: "Sign in to continue.", status: 401 })
    expect(fails({ where: { text: "$me" } }, "u7").error).toContain("only be used with")
  })
})

describe("normalizeQuery sort, limit and expand", () => {
  it("sorts by createdAt, updatedAt or a number or date field", () => {
    expect(ok({ sort: [{ field: "likes", dir: "desc" }, { field: "due" }] }).sort).toEqual([{ field: "likes", dir: "desc" }, { field: "due", dir: "desc" }])
    expect(fails({ sort: [{ field: "text" }] }).error).toContain("Sort by")
    expect(fails({ sort: [{ field: "likes" }, { field: "due" }, { field: "createdAt" }] }).error).toContain("1 or 2")
    expect(fails({ sort: [{ field: "likes", dir: "up" }] }).error).toContain("asc")
  })

  it("keeps the limit between 1 and 100", () => {
    expect(ok({ limit: 100 }).limit).toBe(100)
    for (const limit of [0, 101, 1.5, "10"]) expect(fails({ limit }).status).toBe(400)
  })

  it("expands relation fields only, at most three", () => {
    expect(ok({ expand: ["author"] }).expand).toEqual(["author"])
    expect(fails({ expand: ["text"] }).error).toContain("not a relation field")
    expect(fails({ expand: ["author", "author", "author", "author"] }).error).toContain("up to 3")
  })
})

describe("cursors", () => {
  const sort = [{ field: "likes", dir: "desc" as const }]

  it("round-trips the sort values and id of the last row", () => {
    const cursor = encodeCursor(sort, { id: "r9", likes: 4 })
    expect(ok({ sort, cursor }).after).toEqual({ values: [4], id: "r9" })
  })

  it("keeps a null sort value", () => {
    expect(ok({ sort, cursor: encodeCursor(sort, { id: "r1", likes: null }) }).after).toEqual({ values: [null], id: "r1" })
  })

  it("refuses a cursor from a different ordering, and garbage", () => {
    const cursor = encodeCursor(sort, { id: "r9", likes: 4 })
    expect(fails({ cursor }).error).toContain("doesn't match")
    expect(fails({ sort, cursor: "%%%" }).error).toContain("isn't valid")
    expect(fails({ sort, cursor: 5 }).error).toContain("nextCursor")
  })
})
