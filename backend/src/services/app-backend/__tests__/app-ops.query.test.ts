import { describe, expect, it, vi } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { runAppOp, type OpContext } from "../app-ops"
import type { AppServices } from "../contract"

type Row = Record<string, unknown>

const col = (name: string, fields: unknown[], extra: Record<string, unknown> = {}) => ({ name, label: name, fields, seed: [], ...extra })
const model = (parentAccess?: unknown, postAccess?: unknown) =>
  normalizeDataModel(
    {
      collections: [
        col("profiles", [{ name: "handle", type: "string" }], parentAccess ? { access: parentAccess } : {}),
        col("posts", [{ name: "author", type: "relation", to: "profiles" }, { name: "text", type: "text" }], { derived: { liked: { exists: "likes.post", by: "owner" } }, ...(postAccess ? { access: postAccess } : {}) }),
        col("likes", [{ name: "post", type: "relation", to: "posts" }], {}),
        col("notes", [{ name: "text", type: "text" }]),
      ],
      settings: {},
      user: { name: "A", email: "a@b.c" },
    },
    "h"
  )

const users: Record<string, { id: string; name: string; email: string }> = { ta: { id: "ua", name: "Ann", email: "a@x.y" } }

function setup(items: Row[] = [], parents: Row[] = []) {
  const data = {
    list: vi.fn(async () => items),
    get: vi.fn(async () => items[0] ?? null),
    query: vi.fn(async (collection: string) => ({ items: collection === "profiles" ? parents : items.map((r) => ({ ...r })) })),
    insert: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
    settings: vi.fn(async () => ({})),
    setSetting: vi.fn(),
    version: vi.fn(async () => 1),
  }
  const auth = { current: vi.fn(async (t: string) => users[t] ?? null), signUp: vi.fn(), signIn: vi.fn(), signOut: vi.fn(), resetPassword: vi.fn() }
  const services = { data, auth, upload: vi.fn() } as unknown as AppServices
  const ctx = (m = model(), session = "", over: Partial<OpContext> = {}): OpContext => ({ services, model: m, session, declaredOnly: true, ...over })
  return { data, auth, ctx }
}

describe("query op", () => {
  it("validates the request against the data model and hands the normalised query to the provider", async () => {
    const { data, ctx } = setup([{ id: "p1", author: "a1" }])
    await runAppOp(ctx(), { op: "query", collection: "posts", where: { text: { contains: "hi" } }, limit: 5 })
    expect(data.query).toHaveBeenCalledWith("posts", expect.objectContaining({ limit: 5, where: [{ field: "text", op: "contains", value: "hi" }] }))
  })

  it("answers 400 for a bad query and 404 for a collection the model doesn't have", async () => {
    const { ctx } = setup()
    await expect(runAppOp(ctx(), { op: "query", collection: "posts", where: { nope: 1 } })).rejects.toMatchObject({ status: 400 })
    await expect(runAppOp(ctx(), { op: "query", collection: "ghost" })).rejects.toMatchObject({ status: 404 })
    await expect(runAppOp({ ...ctx(), model: null, declaredOnly: false }, { op: "query", collection: "posts" })).rejects.toMatchObject({ status: 404 })
  })

  it("replaces $me with the signed-in user's id, and asks an anonymous caller to sign in", async () => {
    const { data, ctx } = setup()
    await runAppOp(ctx(model(), "ta"), { op: "query", collection: "notes", where: { ownerId: "$me" } })
    expect(data.query).toHaveBeenCalledWith("notes", expect.objectContaining({ where: [{ field: "ownerId", op: "eq", value: "ua" }] }))
    await expect(runAppOp(ctx(), { op: "query", collection: "notes", where: { ownerId: "$me" } })).rejects.toMatchObject({ status: 401 })
  })

  it("applies the collection's read rule: a private collection is narrowed to the caller, an unreadable one is refused", async () => {
    const { data, ctx } = setup()
    await expect(runAppOp(ctx(model(undefined, "private")), { op: "query", collection: "posts" })).rejects.toMatchObject({ status: 401 })
    await runAppOp(ctx(model(undefined, "private"), "ta"), { op: "query", collection: "posts" })
    expect(data.query).toHaveBeenLastCalledWith("posts", expect.anything(), { ownerId: "ua", viewerId: "ua" })
    await expect(runAppOp(ctx(model(undefined, { read: "none", create: "none", update: "none", delete: "none" }), "ta"), { op: "query", collection: "posts" })).rejects.toMatchObject({ status: 403 })
  })

  it("doesn't look the caller up for a collection with no rules and no per-user fields", async () => {
    const { auth, ctx } = setup()
    await runAppOp(ctx(model(), "ta"), { op: "query", collection: "notes" })
    expect(auth.current).not.toHaveBeenCalled()
  })
})

describe("per-user derived fields", () => {
  it("tells the provider who is looking on list, get and query, and nothing when nobody is signed in", async () => {
    const { data, ctx } = setup([{ id: "p1" }])
    for (const op of [{ op: "list", collection: "posts" }, { op: "get", collection: "posts", id: "p1" }, { op: "query", collection: "posts" }]) await runAppOp(ctx(model(), "ta"), op)
    expect(data.list).toHaveBeenCalledWith("posts", { viewerId: "ua" })
    expect(data.get).toHaveBeenCalledWith("posts", "p1", { viewerId: "ua" })
    expect(data.query).toHaveBeenCalledWith("posts", expect.anything(), { viewerId: "ua" })
    await runAppOp(ctx(), { op: "list", collection: "posts" })
    expect(data.list).toHaveBeenLastCalledWith("posts")
  })
})

describe("expand", () => {
  const posts = [{ id: "p1", author: "a1" }, { id: "p2", author: "a2" }, { id: "p3", author: "a1" }, { id: "p4", author: null }]
  const profiles = [{ id: "a1", handle: "ann" }]

  it("fetches each distinct parent once and embeds it under <field>_, null where it isn't found", async () => {
    const { data, ctx } = setup(posts, profiles)
    const page = (await runAppOp(ctx(), { op: "query", collection: "posts", expand: ["author"] })) as { items: Row[] }
    const [, parentQuery] = data.query.mock.calls.find((c) => c[0] === "profiles") as unknown as [string, { where: unknown[] }]
    expect(parentQuery.where).toEqual([{ field: "id", op: "in", value: ["a1", "a2"] }])
    expect(page.items.map((p) => p.author_)).toEqual([profiles[0], null, profiles[0], null])
  })

  it("leaves a parent the caller may not read unexpanded instead of failing the page, and narrows one they may read to their own", async () => {
    const hidden = setup(posts, profiles)
    const page = (await runAppOp(hidden.ctx(model("private")), { op: "query", collection: "posts", expand: ["author"] })) as { items: Row[] }
    expect(page.items.every((p) => p.author_ === null)).toBe(true)
    expect(hidden.data.query.mock.calls.some((c) => c[0] === "profiles")).toBe(false)

    const own = setup(posts, profiles)
    await runAppOp(own.ctx(model("private"), "ta"), { op: "query", collection: "posts", expand: ["author"] })
    expect(own.data.query).toHaveBeenCalledWith("profiles", expect.anything(), { ownerId: "ua" })
  })

  it("makes no parent query when no item has a parent", async () => {
    const { data, ctx } = setup([{ id: "p1", author: null }])
    const page = (await runAppOp(ctx(), { op: "query", collection: "posts", expand: ["author"] })) as { items: Row[] }
    expect(page.items[0].author_).toBeNull()
    expect(data.query).toHaveBeenCalledTimes(1)
  })
})
