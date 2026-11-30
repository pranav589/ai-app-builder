import { describe, expect, it } from "vitest"

import { validateManifest } from "../schema"

const base = (collection: Record<string, unknown>) => ({
  schemaVersion: 1,
  app: { name: "App", slug: "app" },
  screens: { home: { title: "Home", presentation: "stack" } },
  navigation: { tabs: [], initial: "home" },
  collections: { posts: { label: "Posts", fields: { text: { type: "text" } }, seed: [], ...collection } },
})

describe("manifest collection access", () => {
  it("accepts a collection with no access, a preset, or explicit rules", () => {
    expect(validateManifest(base({})).manifest).toBeDefined()
    expect(validateManifest(base({ access: "shared" })).manifest?.collections.posts.access).toBe("shared")
    expect(validateManifest(base({ access: { read: "public", create: "signedIn", update: "owner", delete: "none" } })).manifest).toBeDefined()
  })

  it("rejects an unknown preset or an incomplete rule set", () => {
    expect(validateManifest(base({ access: "secret" })).manifest).toBeUndefined()
    expect(validateManifest(base({ access: { read: "public" } })).manifest).toBeUndefined()
  })

  it("reserves ownerId as a field name, since the server sets it", () => {
    const r = validateManifest(base({ fields: { ownerId: { type: "string" } } }))
    expect(r.manifest).toBeUndefined()
    expect(r.diagnostics.some((d) => d.code === "reserved_field")).toBe(true)
  })
})
