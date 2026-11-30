import { describe, expect, it } from "vitest"

import { ACCESS_PRESETS, isOpenAccess, parseAccessSetting, resolveAccess } from "../access"
import { normalizeDataModel } from "../data-model"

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
