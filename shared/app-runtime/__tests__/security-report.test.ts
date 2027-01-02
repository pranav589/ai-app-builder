import { describe, expect, it } from "vitest"

import type { DataCollection } from "../data-model-types"
import { securityReport } from "../security-report"

const col = (name: string, access: DataCollection["access"], fields: string[] = ["title"]): DataCollection => ({
  name,
  label: name,
  access,
  seed: [],
  fields: fields.map((f) => ({ name: f, type: "string", label: f })),
})

describe("securityReport", () => {
  it("says nothing about an app that isn't connected", () => {
    expect(securityReport([col("notes", "open")], false)).toEqual({ connected: false, collections: [], issues: [] })
  })

  it("lists each collection's resolved rules", () => {
    const r = securityReport([col("posts", "shared"), col("notes", "private")], true)
    expect(r.collections).toEqual([
      { name: "posts", read: "public", create: "signedIn", update: "owner", delete: "owner" },
      { name: "notes", read: "owner", create: "signedIn", update: "owner", delete: "owner" },
    ])
    expect(r.issues).toEqual([])
  })

  it("flags public edits, deletes and creates in an app with accounts", () => {
    const r = securityReport([col("notes", "private"), col("tags", "open")], true)
    expect(r.issues.map((i) => i.id)).toEqual(["publicWrite:tags", "publicCreate:tags"])
  })

  it("flags a publicly readable collection with personal fields", () => {
    const r = securityReport([col("profiles", "shared", ["name", "email"]), col("notes", "private")], true)
    expect(r.issues.map((i) => i.id)).toEqual(["publicPersonal:profiles"])
  })

  it("flags a role anyone may take that changes other people's records", () => {
    const orders = col("orders", { read: "owner", create: "signedIn", update: { role: ["driver", "cook"] }, delete: { role: "driver" } })
    const roles = { driver: { label: "Driver", join: "self" as const }, cook: { label: "Cook", join: "given" as const } }
    expect(securityReport([orders], true, roles).issues.map((i) => i.id)).toEqual(["openRole:orders:driver"])
  })

  it("mentions an app with no sign-in once", () => {
    expect(securityReport([col("a", undefined), col("b", undefined)], true).issues.map((i) => i.id)).toEqual(["noAccounts"])
  })
})
