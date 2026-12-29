import { describe, expect, it } from "vitest"

import { ACCESS_PRESETS, answerableRequests, describeAccess, describeRule, groupField, isOpenAccess, memberLink, openedAccess, parseAccessSetting, partyLink, resolveAccess } from "../access"
import { normalizeDataModel } from "../data-model"
import type { AccessSetting } from "../data-model-types"

describe("resolveAccess", () => {
  it("treats a collection with no setting as open, so apps built before access rules behave as they did", () => {
    expect(resolveAccess(undefined)).toEqual(ACCESS_PRESETS.open)
    expect(isOpenAccess(resolveAccess(undefined))).toBe(true)
  })

  it("expands the presets", () => {
    expect(resolveAccess("shared")).toEqual({ read: "public", create: "signedIn", update: "owner", delete: "owner" })
    expect(resolveAccess("private")).toEqual({ read: "owner", create: "signedIn", update: "owner", delete: "owner" })
    expect(isOpenAccess(resolveAccess("shared"))).toBe(false)
  })

  it("passes spelled-out rules through", () => {
    const rules = { read: "signedIn", create: "none", update: "none", delete: "none" } as const
    expect(resolveAccess(rules)).toEqual(rules)
  })
})

describe("parseAccessSetting", () => {
  it("accepts presets and complete rule sets", () => {
    expect(parseAccessSetting("shared")).toBe("shared")
    expect(parseAccessSetting({ read: "public", create: "owner", update: "owner", delete: "none" })).toEqual({ read: "public", create: "owner", update: "owner", delete: "none" })
  })

  it("rejects anything else, so a bad AI answer leaves the collection open instead of half-protected", () => {
    expect(parseAccessSetting("secret")).toBeUndefined()
    expect(parseAccessSetting({ read: "public" })).toBeUndefined()
    expect(parseAccessSetting({ read: "public", create: "everyone", update: "owner", delete: "owner" })).toBeUndefined()
    expect(parseAccessSetting(["shared"])).toBeUndefined()
    expect(parseAccessSetting(null)).toBeUndefined()
  })
})

describe("normalizeDataModel", () => {
  const user = { name: "A", email: "a@b.c" }

  it("keeps a valid access setting and drops an invalid one", () => {
    const m = normalizeDataModel(
      {
        collections: [
          { name: "posts", label: "Posts", fields: [], seed: [], access: "shared" },
          { name: "notes", label: "Notes", fields: [], seed: [], access: "everyone" },
        ],
        settings: {},
        user,
      },
      "h"
    )
    expect(m.collections.find((c) => c.name === "posts")?.access).toBe("shared")
    expect(m.collections.find((c) => c.name === "notes")).not.toHaveProperty("access")
  })

  it("does not let a field be named ownerId, which the server sets", () => {
    const m = normalizeDataModel({ collections: [{ name: "posts", label: "Posts", fields: [{ name: "ownerId", type: "string" }, { name: "text", type: "text" }], seed: [] }], settings: {}, user }, "h")
    expect(m.collections[0].fields.map((f) => f.name)).toEqual(["text"])
  })
})

describe("members-only rules", () => {
  const MEMBER = { member: "memberships.group" }
  const user = { name: "A", email: "a@b.c" }
  const raw = (messagesAccess: unknown) => ({
    collections: [
      { name: "groups", label: "Groups", fields: [{ name: "title", type: "string" }], seed: [], access: "shared" },
      { name: "memberships", label: "Members", fields: [{ name: "group", type: "relation", to: "groups" }], seed: [], access: "private" },
      { name: "messages", label: "Messages", fields: [{ name: "group", type: "relation", to: "groups" }], seed: [], access: messagesAccess },
    ],
    settings: {},
    user,
  })

  it("parses a member rule and nothing looser", () => {
    expect(parseAccessSetting({ read: MEMBER, create: MEMBER, update: "owner", delete: "owner" })).toEqual({ read: MEMBER, create: MEMBER, update: "owner", delete: "owner" })
    expect(parseAccessSetting({ read: { member: "memberships" }, create: "owner", update: "owner", delete: "owner" })).toBeUndefined()
    expect(parseAccessSetting({ read: { member: "a.b", role: "admin" }, create: "owner", update: "owner", delete: "owner" })).toEqual({ read: { member: "a.b" }, create: "owner", update: "owner", delete: "owner" })
  })

  it("keeps rules that resolve and turns the rest into owner-only, never open", () => {
    const ok = normalizeDataModel(raw({ read: MEMBER, create: MEMBER, update: "owner", delete: "owner" }), "h")
    expect(ok.collections[2].access).toEqual({ read: MEMBER, create: MEMBER, update: "owner", delete: "owner" })
    const bad = normalizeDataModel(raw({ read: { member: "ghosts.group" }, create: MEMBER, update: "owner", delete: "owner" }), "h")
    expect(bad.collections[2].access).toEqual({ read: "owner", create: MEMBER, update: "owner", delete: "owner" })
  })

  it("names the field that ties a record to its group", () => {
    const m = normalizeDataModel(raw({ read: MEMBER, create: MEMBER, update: "owner", delete: "owner" }), "h")
    expect(groupField(m.collections[2], m.collections)).toBe("group")
    expect(groupField(m.collections[0], m.collections)).toBeUndefined()
    expect(memberLink(MEMBER, "read", "groups", m.collections)).toEqual({ memberships: "memberships", group: "group", field: "id" })
  })
})

describe("answerableRequests", () => {
  const books = { name: "books", fields: [{ name: "title", type: "string" as const }], access: "shared" as const }
  const status = { name: "status", type: "enum" as const, options: ["pending", "accepted", "declined"] }
  const requests = { name: "requests", fields: [{ name: "book", type: "relation" as const, to: "books" }, status], access: "shared" as const }
  const fixed = (all: Parameters<typeof answerableRequests>[0]) => answerableRequests(all).at(-1)!.access

  it("lets the owner of what a request is about answer it", () => {
    expect(fixed([books, requests])).toEqual({ read: "public", create: "signedIn", update: { party: "book" }, delete: "owner" })
    expect(fixed([books, { ...requests, access: "private" }])).toEqual({ read: { party: "book" }, create: "signedIn", update: { party: "book" }, delete: "owner" })
  })

  it("changes nothing when there is nobody to answer, or no telling who", () => {
    const booking = { ...requests, fields: [requests.fields[0], { ...status, options: ["upcoming", "cancelled"] }] }
    expect(fixed([books, booking])).toBe("shared")
    expect(fixed([{ ...books, access: undefined }, requests])).toBe("shared")
    expect(fixed([books, { ...requests, fields: [...requests.fields, { name: "swap", type: "relation", to: "books" }] }])).toBe("shared")
    expect(fixed([books, { ...requests, access: undefined }])).toBeUndefined()
  })
})

describe("openedAccess", () => {
  const requests = (access?: AccessSetting) => [{ name: "requests", label: "Requests", fields: [], access }]
  const owner = { read: "owner", create: "signedIn", update: "owner", delete: "owner" } as const

  it("says in plain words who gains what", () => {
    expect(openedAccess(requests(owner), requests({ ...owner, update: { party: "book" } }))).toEqual([
      "Who can change requests: now only the person who added them. After this, the person who added them, and the owner of the book.",
    ])
    expect(openedAccess(requests("private"), requests("shared"))).toHaveLength(1)
    expect(openedAccess(requests({ ...owner, read: { member: "m.group" } }), requests({ ...owner, read: { party: "book" } }))).toHaveLength(1)
  })

  it("is empty when nobody gains anything: the same rules, tighter ones, a new or removed collection", () => {
    expect(openedAccess(requests("shared"), requests(ACCESS_PRESETS.shared))).toEqual([])
    expect(openedAccess(requests(undefined), requests("private"))).toEqual([])
    expect(openedAccess(requests({ ...owner, create: "owner" }), requests(owner))).toEqual([])
    expect(openedAccess([], requests("open"))).toEqual([])
    expect(openedAccess(requests("private"), [])).toEqual([])
  })

  it("describes the rules for the AI only when an app has some", () => {
    expect(describeAccess(requests())).toBe("")
    expect(describeAccess(requests(owner))).toBe('- "requests": read: owner, create: signedIn, update: owner, delete: owner')
  })
})

describe("party rules", () => {
  const all = [
    { name: "books", fields: [{ name: "title", type: "string" as const }] },
    { name: "loans", fields: [{ name: "book", type: "relation" as const, to: "books" }, { name: "note", type: "string" as const }] },
  ]

  it("parses { party } with a field name, and nothing looser", () => {
    expect(parseAccessSetting({ read: { party: "book" }, create: "signedIn", update: { party: "book" }, delete: "owner" })).toMatchObject({ read: { party: "book" } })
    expect(parseAccessSetting({ read: { party: "book.owner" }, create: "signedIn", update: "owner", delete: "owner" })).toBeUndefined()
  })

  it("resolves to the parent a relation points at, and refuses create or a field that isn't a relation", () => {
    expect(partyLink({ party: "book" }, "update", "loans", all)).toEqual({ parent: "books", field: "book" })
    expect(partyLink({ party: "note" }, "read", "loans", all)).toHaveProperty("problem")
    expect(partyLink({ party: "book" }, "create", "loans", all)).toHaveProperty("problem")
  })

  it("reads as words in the access table", () => {
    expect(describeRule({ party: "book" })).toBe("creator or book's owner")
  })
})
