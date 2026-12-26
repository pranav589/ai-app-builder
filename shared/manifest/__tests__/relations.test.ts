import { describe, expect, it } from "vitest"

import { validateManifest } from "../schema"

const collections = (c: Record<string, unknown>) => ({
  schemaVersion: 1,
  app: { name: "App", slug: "app" },
  screens: { home: { title: "Home", presentation: "stack" } },
  navigation: { tabs: [], initial: "home" },
  collections: c,
})
const posts = { label: "Posts", fields: { text: { type: "text" } }, seed: [{ id: "p1", text: "hi" }] }
const likes = (extra: Record<string, unknown> = {}) => ({ label: "Likes", fields: { post: { type: "relation", to: "posts" } }, seed: [], ...extra })
const codes = (raw: unknown) => validateManifest(raw).diagnostics.map((d) => d.code)

describe("manifest relations", () => {
  it("accepts a relation, a unique set, and derived fields that point back", () => {
    const r = validateManifest(
      collections({
        posts: { ...posts, derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } },
        likes: likes({ unique: [["post", "ownerId"]] }),
      })
    )
    expect(r.diagnostics).toEqual([])
    expect(r.manifest).toBeDefined()
  })

  it("rejects a relation with no target or an unknown target", () => {
    expect(codes(collections({ a: { label: "A", fields: { x: { type: "relation" } }, seed: [] } }))).toContain("relation_target")
    expect(codes(collections({ a: { label: "A", fields: { x: { type: "relation", to: "ghost" } }, seed: [] } }))).toContain("relation_target")
  })

  it("accepts a relation to its own collection, checking its seed against its own records", () => {
    const comments = (parent: string) => ({ label: "Comments", fields: { parent: { type: "relation", to: "comments" } }, seed: [{ id: "c1" }, { id: "c2", parent }] })
    expect(codes(collections({ comments: comments("c1") }))).toEqual([])
    expect(codes(collections({ comments: comments("c9") }))).toContain("dangling_relation")
  })

  it("rejects to/onDelete on a field that isn't a relation", () => {
    expect(codes(collections({ a: { label: "A", fields: { x: { type: "string", to: "a" } }, seed: [] } }))).toContain("relation_only")
  })

  it("names the seed row whose relation points at nothing", () => {
    const r = validateManifest(collections({ posts, likes: likes({ seed: [{ id: "l1", post: "p404" }] }) }))
    expect(r.manifest).toBeUndefined()
    expect(r.diagnostics.find((d) => d.code === "dangling_relation")?.message).toContain("p404")
    expect(codes(collections({ posts, likes: likes({ seed: [{ id: "l1", post: "p1" }, { id: "l2", post: null }] }) }))).toEqual([])
  })

  it("accepts collections that point at each other", () => {
    const a = { label: "A", fields: { b: { type: "relation", to: "b" } }, seed: [] }
    const b = { label: "B", fields: { a: { type: "relation", to: "a" } }, seed: [] }
    expect(codes(collections({ a, b }))).toEqual([])
  })

  it("rejects a unique set naming an undeclared field (ownerId is always allowed)", () => {
    expect(codes(collections({ posts, likes: likes({ unique: [["post", "ownerId"]] }) }))).toEqual([])
    expect(codes(collections({ posts, likes: likes({ unique: [["ghost"]] }) }))).toContain("unknown_field")
  })

  it("rejects a derived field with a source that isn't a relation back at its collection, or that reuses a field name", () => {
    expect(codes(collections({ posts: { ...posts, derived: { n: { count: "likes.nothing" } } }, likes: likes() }))).toContain("derived_source")
    expect(codes(collections({ posts: { ...posts, derived: { n: { count: "posts.text" } } }, likes: likes() }))).toContain("derived_source")
    expect(codes(collections({ posts: { ...posts, derived: { text: { count: "likes.post" } } }, likes: likes() }))).toContain("derived_name")
  })
})
