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

describe("members-only access", () => {
  const MEMBER = { member: "memberships.group" }
  const app = (over: { messages?: Record<string, unknown>; memberships?: Record<string, unknown>; groups?: Record<string, unknown> } = {}) => ({
    ...base({}),
    collections: {
      groups: { label: "Groups", fields: { title: { type: "string" } }, seed: [], access: { read: MEMBER, create: "signedIn", update: "owner", delete: "owner" }, ...over.groups },
      memberships: { label: "Memberships", fields: { group: { type: "relation", to: "groups" } }, seed: [], access: "private", ...over.memberships },
      messages: { label: "Messages", fields: { text: { type: "text" }, group: { type: "relation", to: "groups" } }, seed: [], access: { read: MEMBER, create: MEMBER, update: "owner", delete: "owner" }, ...over.messages },
    },
  })
  const problems = (raw: unknown) => validateManifest(raw).diagnostics.filter((d) => d.code === "member_rule").map((d) => `${d.path}: ${d.message}`)

  it("accepts rules on the group and on records that belong to it", () => {
    expect(validateManifest(app()).diagnostics).toEqual([])
  })

  it("explains a rule that can't be checked", () => {
    expect(problems(app({ groups: { access: { read: MEMBER, create: MEMBER, update: "owner", delete: "owner" } } }))).toEqual([
      expect.stringMatching(/groups\/access\/create: A new "groups" has no members yet/),
    ])
    expect(problems(app({ memberships: { access: "open" } })).join()).toMatch(/"memberships" needs "create": "signedIn"/)
    expect(problems(app({ messages: { fields: { text: { type: "text" } } } }))).toEqual([
      expect.stringMatching(/messages\/access\/read: "messages" needs exactly one relation field pointing at "groups"/),
      expect.stringMatching(/messages\/access\/create/),
    ])
    expect(problems(app({ messages: { access: { read: { member: "memberships.title" }, create: "signedIn", update: "owner", delete: "owner" } } })).join()).toMatch(/must be "<collection>.<relation field>"/)
  })
})
