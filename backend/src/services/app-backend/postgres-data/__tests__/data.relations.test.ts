import { beforeEach, describe, expect, it, vi } from "vitest"

// The SQL the data API sends for relations, unique sets, derived values and queries, checked against a
// fake driver. (These same paths were also run once against a real in-process Postgres.)
const h = vi.hoisted(() => {
  const unsafe = vi.fn()
  const sql = Object.assign(vi.fn(), { unsafe, json: (v: unknown) => v, end: vi.fn(async () => {}) })
  return { unsafe, sql }
})
vi.mock("postgres", () => ({ default: vi.fn(() => h.sql) }))

import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { normalizeQuery } from "@app/shared/app-runtime/query"
import { dataApi, syncSchema } from "../data"

const env = { DATABASE_URL: "postgres://fake" }
const col = (name: string, fields: unknown[], extra: Record<string, unknown> = {}) => ({ name, label: name, fields, seed: [], ...extra })
// Children are listed before their parents on purpose.
const model = normalizeDataModel(
  {
    collections: [
      col("likes", [{ name: "post", type: "relation", to: "posts", onDelete: "cascade" }], { unique: [["post", "ownerId"]] }),
      col("posts", [{ name: "text", type: "text" }, { name: "score", type: "number" }], {
        derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } },
        seed: [{ id: "s1", text: "seed" }],
      }),
    ],
    settings: {},
    user: { name: "A", email: "a@b.c" },
  },
  "h"
)
const queries = () => h.unsafe.mock.calls.map((c) => String(c[0]))
const last = () => h.unsafe.mock.calls.at(-1) as [string, unknown[]]
const dbError = (code: string) => Object.assign(new Error("db"), { code })

beforeEach(() => {
  h.unsafe.mockReset()
  h.unsafe.mockResolvedValue([])
})

describe("syncSchema with relations", () => {
  it("creates both tables before the foreign key with the declared delete rule, and the unique index", async () => {
    h.unsafe.mockImplementation(async (q: string) => (/count\(\*\)/.test(q) ? [{ n: 0 }] : []))
    await syncSchema(env, model)
    const q = queries()
    const posts = q.findIndex((s) => s.includes("create table if not exists app_c_posts"))
    const fk = q.findIndex((s) => s.includes('add constraint "fk_app_c_likes_post" foreign key ("post") references app_c_posts(id) on delete cascade not valid'))
    expect(posts).toBeGreaterThan(-1)
    expect(fk).toBeGreaterThan(posts)
    expect(q.some((s) => s.includes('create unique index if not exists "app_c_likes_uq_post_owner_id" on app_c_likes ("post", "owner_id")'))).toBe(true)
  })

  it("seeds a relation to its own collection after every row is in, whatever order the rows come in", async () => {
    const threads = normalizeDataModel(
      {
        collections: [
          col("comments", [{ name: "text", type: "text" }, { name: "parent", type: "relation", to: "comments", onDelete: "cascade" }], {
            seed: [{ id: "c2", text: "reply", parent: "c1" }, { id: "c1", text: "top" }],
          }),
        ],
        settings: {},
        user: { name: "A", email: "a@b.c" },
      },
      "h"
    )
    h.unsafe.mockImplementation(async (q: string) => (/count\(\*\)/.test(q) ? [{ n: 0 }] : []))
    await syncSchema(env, threads)
    const calls = h.unsafe.mock.calls as [string, unknown[] | undefined][]
    const inserts = calls.filter(([q]) => q.startsWith("insert into app_c_comments"))
    expect(inserts.map(([, p]) => p?.[0])).toEqual(["c2", "c1"])
    expect(inserts.every(([q, p]) => p?.[q.split("(")[1].split(", ").indexOf('"parent"')] === null)).toBe(true)
    const link = calls.findIndex(([q]) => q.startsWith('update app_c_comments set "parent" = $1 where id = $2'))
    expect(calls[link][1]).toEqual(["c1", "c2"])
    expect(link).toBeGreaterThan(calls.indexOf(inserts[1]))
    expect(calls.findIndex(([q]) => q.includes("references app_c_comments(id) on delete cascade"))).toBeLessThan(calls.indexOf(inserts[0]))
  })

  it("keeps going when a unique index can't be created over rows that already break it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    h.unsafe.mockImplementation(async (q: string) => {
      if (/create unique index/.test(q)) throw dbError("23505")
      return /count\(\*\)/.test(q) ? [{ n: 1 }] : []
    })
    await expect(syncSchema(env, model)).resolves.toBeUndefined()
  })
})

describe("writes", () => {
  it("stores a blank relation as null, since a foreign key accepts no other 'none'", async () => {
    h.unsafe.mockResolvedValueOnce([{ id: "r1", created_at: "2026-11-29T10:00:00Z", post: null, extra: {} }])
    await dataApi("rel1", env, model).insert("likes", { post: "" })
    expect(last()[1]).toContain(null)
    expect(last()[1]).not.toContain("")
  })

  it("says a location is text before it is JSON, or the driver would encode it a second time", async () => {
    const places = normalizeDataModel({ collections: [col("places", [{ name: "at", type: "location" }, { name: "name", type: "string" }])], settings: {}, user: { name: "A", email: "a@b.c" } }, "h")
    h.unsafe.mockResolvedValue([{ id: "p1", created_at: "2026-11-29T10:00:00Z", extra: {} }])
    await dataApi("rel3", env, places).insert("places", { at: { lat: 1, lng: 2 }, name: "x" }, "ana")
    expect(last()[0]).toContain('(id, "at", "name", owner_id, extra) values ($1, $2::text::jsonb, $3, $4, $5::jsonb)')
    await dataApi("rel3", env, places).update("places", "p1", { name: "y", at: { lat: 3, lng: 4 } })
    expect(queries().some((q) => q.includes('"at" = $2::text::jsonb, "name" = $3'))).toBe(true)
  })

  it.each([
    ["a duplicate", "23505", 409, (a: ReturnType<typeof dataApi>) => a.insert("likes", { post: "s1" })],
    ["a reference to nothing", "23503", 400, (a: ReturnType<typeof dataApi>) => a.insert("likes", { post: "ghost" })],
    ["a reference to nothing on update", "23503", 400, (a: ReturnType<typeof dataApi>) => a.update("likes", "l1", { post: "ghost" })],
    ["deleting a parent that is still used (foreign key)", "23503", 409, (a: ReturnType<typeof dataApi>) => a.remove("posts", "s1")],
    ["deleting a parent that is still used (restrict)", "23001", 409, (a: ReturnType<typeof dataApi>) => a.remove("posts", "s1")],
  ])("answers %s as a %i instead of a 500", async (_label, code, status, call) => {
    h.unsafe.mockRejectedValue(dbError(code))
    await expect(call(dataApi("rel2", env, model))).rejects.toMatchObject({ status })
  })
})

describe("reads with derived values", () => {
  const row = { id: "s1", created_at: "2026-11-29T10:00:00Z", owner_id: null, text: "seed", score: null, extra: {}, _d_likeCount: 3, _d_liked: true }

  it("selects the count and the viewer's flag, passing the viewer as a parameter", async () => {
    h.unsafe.mockResolvedValueOnce([row])
    const [rec] = await dataApi("rel3", env, model).list("posts", { viewerId: "u1" })
    const [query, params] = last()
    expect(query).toContain('(select count(*) from app_c_likes d where d."post" = t.id)::int as "_d_likeCount"')
    expect(query).toContain('exists(select 1 from app_c_likes d where d."post" = t.id and d.owner_id = $1) as "_d_liked"')
    expect(params).toEqual(["u1"])
    expect(rec).toMatchObject({ likeCount: 3, liked: true })
  })

  it("answers false for the flag, with no parameter, when nobody is signed in", async () => {
    h.unsafe.mockResolvedValueOnce([row])
    await dataApi("rel4", env, model).get("posts", "s1")
    expect(last()[0]).toContain('false as "_d_liked"')
    expect(last()[1]).toEqual(["s1"])
  })
})

describe("query", () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `r${i}`, created_at: "2026-11-29T10:00:00Z", owner_id: null, text: "t", score: i, extra: {}, _d_likeCount: 0, _d_liked: false }))
  const parse = (raw: unknown) => {
    const r = normalizeQuery(model.collections.find((c) => c.name === "posts")!, raw, "u1")
    if ("error" in r) throw new Error(r.error)
    return r.query
  }

  it("asks for one row more than the page and hands back a cursor for the last row of the page", async () => {
    h.unsafe.mockResolvedValueOnce(rows(4))
    const page = await dataApi("rel5", env, model).query("posts", parse({ limit: 3, sort: [{ field: "score", dir: "asc" }] }))
    expect(last()[0]).toMatch(/limit 4$/)
    expect(page.items.map((r) => r.id)).toEqual(["r0", "r1", "r2"])
    const again = parse({ limit: 3, sort: [{ field: "score", dir: "asc" }], cursor: page.nextCursor })
    expect(again.after).toEqual({ values: [2], id: "r2" })
  })

  it("has no cursor on the last page", async () => {
    h.unsafe.mockResolvedValueOnce(rows(2))
    expect((await dataApi("rel6", env, model).query("posts", parse({ limit: 3 }))).nextCursor).toBeUndefined()
  })

  it("is empty, not an error, for a collection whose table doesn't exist yet", async () => {
    h.unsafe.mockRejectedValueOnce(dbError("42P01"))
    expect(await dataApi("rel7", env, model).query("posts", parse({}))).toEqual({ items: [] })
  })
})
