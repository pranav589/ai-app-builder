import { describe, expect, it } from "vitest"

import { dataFromManifest } from "../../manifest/compile"
import type { AppManifest } from "../../manifest/schema"
import { describeDataModel, generateDataTypes, modelSchemaHash, normalizeDataModel } from "../data-model"

const user = { name: "A", email: "a@b.c" }
const model = (collections: unknown[]) => normalizeDataModel({ collections, settings: {}, user }, "h")
const col = (name: string, fields: unknown[] = [], extra: Record<string, unknown> = {}) => ({ name, label: name, fields, seed: [], ...extra })

describe("normalizeDataModel relations", () => {
  it("keeps a relation to another collection with its delete rule", () => {
    const m = model([col("posts"), col("comments", [{ name: "post", type: "relation", to: "posts", onDelete: "cascade" }])])
    expect(m.collections[1].fields[0]).toMatchObject({ name: "post", type: "relation", to: "posts", onDelete: "cascade" })
  })

  it("turns a relation to a missing collection, or without a target, into a plain string", () => {
    const m = model([col("a", [{ name: "x", type: "relation", to: "ghost" }, { name: "none", type: "relation" }])])
    expect(m.collections[0].fields.map((f) => f.type)).toEqual(["string", "string"])
  })

  it("keeps a relation to its own collection, with seed values pointing at its own records", () => {
    const m = model([col("comments", [{ name: "parent", type: "relation", to: "comments" }], { seed: [{ id: "c1" }, { id: "c2", parent: "c1" }, { id: "c3", parent: "c9" }] })])
    expect(m.collections[0].fields[0]).toMatchObject({ type: "relation", to: "comments" })
    expect(m.collections[0].seed.map((r) => r.parent)).toEqual([undefined, "c1", null])
  })

  it("keeps two collections that point at each other", () => {
    const m = model([col("a", [{ name: "b", type: "relation", to: "b" }]), col("b", [{ name: "a", type: "relation", to: "a" }])])
    expect(m.collections.map((c) => c.fields[0].type)).toEqual(["relation", "relation"])
  })

  it("clears a seed value that points at a record the parent doesn't have, and keeps one that does", () => {
    const m = model([
      col("posts", [], { seed: [{ id: "p1" }] }),
      col("comments", [{ name: "post", type: "relation", to: "posts" }], { seed: [{ id: "c1", post: "p1" }, { id: "c2", post: "p9" }] }),
    ])
    expect(m.collections[1].seed.map((r) => r.post)).toEqual(["p1", null])
  })

  it("does not let a field be named like a column the server owns", () => {
    const m = model([col("a", ["id", "ownerId", "createdAt", "updatedAt", "ok"].map((name) => ({ name, type: "string" })))])
    expect(m.collections[0].fields.map((f) => f.name)).toEqual(["ok"])
  })
})

describe("normalizeDataModel unique and derived", () => {
  const likes = col("likes", [{ name: "post", type: "relation", to: "posts" }], { unique: [["post", "ownerId"], ["ghost"], []] })

  it("keeps a unique set whose fields exist (ownerId counts) and drops the rest", () => {
    expect(model([col("posts"), likes]).collections[1].unique).toEqual([["post", "ownerId"]])
  })

  it("keeps a derived field whose source is a relation pointing back at this collection", () => {
    const posts = col("posts", [], { derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } })
    expect(model([posts, likes]).collections[0].derived).toEqual({ likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } })
  })

  it("drops a derived field with a bad source, a clashing name, or a name that isn't a plain identifier", () => {
    const posts = col("posts", [{ name: "text", type: "text" }], {
      derived: {
        text: { count: "likes.post" },
        'x"; drop table y; --': { count: "likes.post" },
        wrong: { count: "likes.nothing" },
        wrongTarget: { count: "posts.text" },
        ok: { count: "likes.post" },
      },
    })
    expect(Object.keys(model([posts, likes]).collections[0].derived ?? {})).toEqual(["ok"])
  })

  it("keeps at most four derived fields", () => {
    const derived = Object.fromEntries(["a", "b", "c", "d", "e"].map((n) => [n, { count: "likes.post" }]))
    expect(Object.keys(model([col("posts", [], { derived }), likes]).collections[0].derived!)).toHaveLength(4)
  })
})

describe("generated types and descriptions", () => {
  const m = model([
    col("posts", [{ name: "text", type: "text" }], { derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } }),
    col("likes", [{ name: "post", type: "relation", to: "posts" }]),
  ])

  it("types a relation as an id and a derived field as an optional read-only value", () => {
    const ts = generateDataTypes(m)
    expect(ts).toContain("post: string")
    expect(ts).toContain("readonly likeCount?: number")
    expect(ts).toContain("readonly liked?: boolean")
    expect(ts).toContain("ownerId?: string | null")
  })

  it("types a link to its own kind as optional, since the top of a thread has none", () => {
    const ts = generateDataTypes(model([col("comments", [{ name: "parent", type: "relation", to: "comments" }])]))
    expect(ts).toContain("parent?: string | null")
    expect(ts).toContain("readonly parent_?: Comment | null")
  })

  it("types the parent a query embeds under <field>_ as optional, so screens can read post.author_?.handle", () => {
    const ts = generateDataTypes(model([col("profiles", [{ name: "handle", type: "string" }]), col("posts", [{ name: "author", type: "relation", to: "profiles" }])]))
    expect(ts).toContain("readonly author_?: Profile | null")
  })

  it("tells the AI which fields are relations and which are computed", () => {
    const text = describeDataModel(m)
    expect(text).toContain("post:relation(posts)")
    expect(text).toContain("Computed (read-only): likeCount, liked")
  })
})

describe("modelSchemaHash", () => {
  const base = () => model([col("posts", [{ name: "text", type: "text" }])])

  it("is stable, and changes for a new field, a relation or a unique set, but not for seed data, labels or access", () => {
    const h = modelSchemaHash(base())
    expect(modelSchemaHash(base())).toBe(h)
    expect(modelSchemaHash(model([col("posts", [{ name: "text", type: "text" }, { name: "pinned", type: "boolean" }])]))).not.toBe(h)
    expect(modelSchemaHash(model([col("posts", [{ name: "text", type: "text" }], { seed: [{ id: "p1", text: "x" }], label: "Renamed", access: "shared" })]))).toBe(h)
  })
})

describe("dataFromManifest", () => {
  const manifest = (collections: AppManifest["collections"]): AppManifest => ({
    schemaVersion: 1,
    app: { name: "App", slug: "app" },
    screens: { home: { title: "Home", presentation: "stack" } },
    navigation: { tabs: [], initial: "home" },
    collections,
    allowedPackages: [],
  })
  const prev = model([col("posts", [{ name: "text", type: "text" }], { seed: [{ id: "p1", text: "kept", image: "https://img" }] })])

  it("brings a new field and access rule into the runtime model, keeping the seed, settings, user and hash", () => {
    const next = dataFromManifest(prev, manifest({ posts: { label: "Posts", fields: { text: { type: "text" }, pinned: { type: "boolean" } }, seed: [], access: "shared" } }))
    expect(next.collections[0].fields.map((f) => f.name)).toEqual(["text", "pinned"])
    expect(next.collections[0].access).toBe("shared")
    expect(next.collections[0].seed).toEqual([{ id: "p1", text: "kept", pinned: false, image: "https://img", createdAt: expect.any(String) }])
    expect(next.hash).toBe("h")
    expect(next.user).toEqual(user)
  })

  it("adds a new collection with the manifest's own seed, and drops one the manifest no longer has", () => {
    const next = dataFromManifest(prev, manifest({ tags: { label: "Tags", fields: { name: { type: "string" } }, seed: [{ id: "t1", name: "a" }] } }))
    expect(next.collections.map((c) => c.name)).toEqual(["tags"])
    expect(next.collections[0].seed).toEqual([{ id: "t1", name: "a" }])
  })
})
