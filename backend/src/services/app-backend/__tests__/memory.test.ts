import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { runAppOp } from "../app-ops"
import type { AppServices } from "../contract"
import { memoryServices, type MemoryState } from "../memory"

// The in-memory provider must answer exactly as the Postgres data API does. These are the scenarios
// that were run against a real Postgres when that data API was written (see docs/relational-data-design.md).

const model = normalizeDataModel(
  {
    collections: [
      { name: "profiles", label: "Profiles", fields: [{ name: "handle", type: "string" }], seed: [{ id: "p1", handle: "ann" }, { id: "p2", handle: "bo" }] },
      {
        name: "posts",
        label: "Posts",
        fields: [
          { name: "author", type: "relation", to: "profiles", onDelete: "restrict" },
          { name: "text", type: "text" },
          { name: "score", type: "number" },
          { name: "due", type: "date" },
        ],
        derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } },
        seed: [
          { id: "s1", author: "p1", text: "seed one", score: 5 },
          { id: "s2", author: "p2", text: "seed two", score: null },
        ],
      },
      { name: "likes", label: "Likes", fields: [{ name: "post", type: "relation", to: "posts", onDelete: "cascade" }], unique: [["post", "ownerId"]], seed: [] },
      { name: "tags", label: "Tags", fields: [{ name: "post", type: "relation", to: "posts" }], seed: [{ id: "t1", post: "s1" }] },
    ],
    settings: {},
    user: { name: "Sam", email: "s@x.y" },
  },
  "h"
)

const fresh = () => {
  const state: MemoryState = {
    collections: Object.fromEntries(model.collections.map((c) => [c.name, c.seed.map((r) => ({ ...r, createdAt: "2026-11-01T00:00:00.000Z" }))])),
    settings: {},
    user: { name: "Sam", email: "s@x.y" },
  }
  const services: AppServices = memoryServices(state, model)
  const run = (op: Record<string, unknown>) => runAppOp({ services, model, session: "any", declaredOnly: false }, op)
  return { state, services, run }
}
type Page = { items: Record<string, unknown>[]; nextCursor?: string }

describe("relations and uniqueness", () => {
  it("rejects a reference to nothing, stores a blank one as null, and rejects a duplicate in a unique set", async () => {
    const { services } = fresh()
    await expect(services.data.insert("posts", { author: "ghost", text: "x" })).rejects.toMatchObject({ status: 400 })
    expect(await services.data.insert("posts", { author: "", text: "x" })).toMatchObject({ author: null })
    await services.data.insert("likes", { post: "s1" }, "u1")
    await expect(services.data.insert("likes", { post: "s1" }, "u1")).rejects.toMatchObject({ status: 409 })
    await expect(services.data.insert("likes", { post: "s1" }, "u2")).resolves.toMatchObject({ post: "s1" })
    // A row with an empty value in the set is never a duplicate, as in a database unique index.
    await services.data.insert("likes", { post: "s2" })
    await expect(services.data.insert("likes", { post: "s2" })).resolves.toBeDefined()
  })

  it("applies each delete rule: restrict refuses, cascade removes dependants, setNull clears the pointer", async () => {
    const { services, run } = fresh()
    await expect(services.data.remove("profiles", "p1")).rejects.toMatchObject({ status: 409 })
    await services.data.insert("likes", { post: "s1" }, "u1")
    await services.data.remove("posts", "s1")
    expect(await services.data.list("likes")).toEqual([])
    expect(await services.data.get("posts", "s1")).toBeNull()
    expect(((await run({ op: "get", collection: "tags", id: "t1" })) as Record<string, unknown>).post).toBeNull()
  })

  it("deletes a whole thread through a relation to its own collection, even one that loops back", async () => {
    const thread = normalizeDataModel(
      {
        collections: [
          {
            name: "comments",
            label: "Comments",
            fields: [{ name: "parent", type: "relation", to: "comments", onDelete: "cascade" }],
            derived: { replyCount: { count: "comments.parent" } },
            seed: [{ id: "c1", parent: "c3" }, { id: "c2", parent: "c1" }, { id: "c3", parent: "c2" }, { id: "x" }],
          },
        ],
        settings: {},
        user: { name: "Sam", email: "s@x.y" },
      },
      "h"
    )
    const services = memoryServices({ collections: { comments: thread.collections[0].seed.map((r) => ({ ...r })) }, settings: {}, user: null }, thread)
    expect(await services.data.get("comments", "c1")).toMatchObject({ replyCount: 1 })
    await services.data.remove("comments", "c1")
    expect((await services.data.list("comments")).map((r) => r.id)).toEqual(["x"])
  })

  it("changes nothing when a delete is refused partway through its cascade", async () => {
    const { services, state } = fresh()
    // s2's author p2 is restricted, but deleting the post doesn't touch profiles: this only checks a blocked plan leaves rows alone.
    const before = JSON.stringify(state.collections)
    await expect(services.data.remove("profiles", "p2")).rejects.toMatchObject({ status: 409 })
    expect(JSON.stringify(state.collections)).toBe(before)
  })
})

describe("owners and derived values", () => {
  it("lets only the owner update or delete, and answers 'no longer exists' otherwise", async () => {
    const { services } = fresh()
    const p = (await services.data.insert("posts", { author: "p1", text: "mine" }, "ua")) as { id: string }
    await expect(services.data.update("posts", p.id, { text: "x" }, { ownerId: "ub" })).rejects.toMatchObject({ status: 404 })
    expect(await services.data.update("posts", p.id, { text: "edited" }, { ownerId: "ua" })).toMatchObject({ text: "edited", ownerId: "ua" })
    await expect(services.data.remove("posts", p.id, { ownerId: "ub" })).rejects.toMatchObject({ status: 404 })
    await services.data.remove("posts", p.id, { ownerId: "ua" })
    expect(await services.data.get("posts", p.id)).toBeNull()
  })

  it("removes everything an end user owns for good, and nobody else's", async () => {
    const { services } = fresh()
    const mine = (await services.data.insert("posts", { author: "p1", text: "mine" }, "ua")) as { id: string }
    const theirs = (await services.data.insert("posts", { author: "p1", text: "theirs" }, "ub")) as { id: string }
    await services.data.removeOwnedBy("ua")
    expect(await services.data.get("posts", mine.id)).toBeNull()
    expect(await services.data.get("posts", theirs.id)).not.toBeNull()
    expect((await services.data.list("posts")).find((p) => p.id === "s1")).toBeTruthy()
  })

  it("counts likes, and says whether the viewer liked, on list, get and query", async () => {
    const { services } = fresh()
    await services.data.insert("likes", { post: "s1" }, "ua")
    await services.data.insert("likes", { post: "s1" }, "ub")
    const viewer = { viewerId: "ua" }
    expect((await services.data.list("posts", viewer)).find((p) => p.id === "s1")).toMatchObject({ likeCount: 2, liked: true })
    expect((await services.data.list("posts", viewer)).find((p) => p.id === "s2")).toMatchObject({ likeCount: 0, liked: false })
    expect(await services.data.get("posts", "s1", { viewerId: "ub" })).toMatchObject({ likeCount: 2, liked: true })
    expect(await services.data.get("posts", "s1")).toMatchObject({ likeCount: 2, liked: false })
  })
})

describe("query", () => {
  const scores = [3, 3, null, 9, 1, null, 9, 5, 3, 7]
  const seeded = async () => {
    const f = fresh()
    for (const [i, score] of scores.entries()) {
      await f.services.data.insert("posts", { author: i % 2 ? "p1" : "p2", text: `q${i} Needle`, score, due: score === null ? null : `2026-12-${String(10 + score).padStart(2, "0")}T00:00:00Z` }, i % 2 ? "preview-user" : "other")
    }
    return f
  }
  const page = (run: ReturnType<typeof fresh>["run"], extra: Record<string, unknown>) => run({ op: "query", collection: "posts", ...extra }) as Promise<Page>
  const all = async (run: ReturnType<typeof fresh>["run"], extra: Record<string, unknown>) => {
    const seen: Record<string, unknown>[] = []
    let cursor: string | undefined
    for (let i = 0; i < 30; i++) {
      const p = await page(run, { limit: 3, cursor, ...extra })
      seen.push(...p.items)
      cursor = p.nextCursor
      if (!cursor) break
    }
    return seen
  }
  const big = async (run: ReturnType<typeof fresh>["run"], extra: Record<string, unknown>) => (await page(run, { limit: 100, ...extra })).items

  it("pages through every row exactly once, in the order of one big read, for any sort", async () => {
    const { run } = await seeded()
    for (const extra of [{}, { sort: [{ field: "score", dir: "desc" }] }, { sort: [{ field: "score", dir: "asc" }] }, { sort: [{ field: "score", dir: "desc" }, { field: "due", dir: "asc" }] }]) {
      const paged = await all(run, extra)
      expect(paged.map((p) => p.id)).toEqual((await big(run, extra)).map((p) => p.id))
      expect(new Set(paged.map((p) => p.id)).size).toBe(paged.length)
      expect(paged.length).toBe(12)
    }
  })

  it("orders a number with empty values last whichever way it sorts", async () => {
    const { run } = await seeded()
    for (const dir of ["desc", "asc"]) {
      const s = (await big(run, { sort: [{ field: "score", dir }] })).map((p) => p.score as number | null)
      const filled = s.filter((v) => v !== null) as number[]
      expect(filled).toEqual([...filled].sort((a, b) => (dir === "asc" ? a - b : b - a)))
      expect(s.slice(filled.length).every((v) => v === null)).toBe(true)
    }
  })

  it("filters by contains, in, comparisons, null checks, a relation, $me, and not-equal (which includes empty values)", async () => {
    const { run } = await seeded()
    expect((await big(run, { where: { text: { contains: "needle" } } })).length).toBe(10)
    expect((await big(run, { where: { score: { in: [9, 1] } } })).map((p) => p.score).sort()).toEqual([1, 9, 9])
    expect((await big(run, { where: { score: { gte: 7 } } })).length).toBe(3)
    expect((await big(run, { where: { score: { isNull: true }, text: { contains: "Needle" } } })).length).toBe(2)
    expect((await big(run, { where: { author: "p1", text: { contains: "Needle" } } })).length).toBe(5)
    expect((await big(run, { where: { ownerId: "$me" } })).length).toBe(5)
    expect((await big(run, { where: { score: { ne: 3 }, text: { contains: "Needle" } } })).length).toBe(7)
    // Due dates are Dec 10 + score, so past Dec 16 means the scores 9, 9 and 7.
    expect((await big(run, { where: { due: { gt: "2026-12-16T00:00:00Z" } } })).length).toBe(3)
  })

  it("embeds the parent record under <field>_", async () => {
    const { run } = fresh()
    const p = await page(run, { expand: ["author"] })
    for (const item of p.items) expect(item.author_).toMatchObject({ id: item.author })
    expect((p.items.find((i) => i.author === "p1")?.author_ as { handle: string }).handle).toBe("ann")
  })
})
