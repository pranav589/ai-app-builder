import { describe, expect, it } from "vitest"
import { describeRule, openedAccess, ruleProblem } from "../access"
import { normalizeDataModel } from "../data-model"
import type { AccessSetting, AppRole, DataModel } from "../data-model-types"
import { notifyRuleProblems } from "../notify-rule"
import { describeJoining, openedRoles, parseRoles, roleProblems } from "../roles"

const order = (access: unknown, extra: object = {}) => ({ name: "orders", label: "Orders", fields: [{ name: "dish", type: "string" }], access, ...extra })
const COOK_RULES = { read: { role: "cook", owner: true }, create: "signedIn", update: { role: "cook" }, delete: "none" }
const model = (roles?: unknown, access: unknown = COOK_RULES) => normalizeDataModel({ collections: [order(access)], roles }, "h")

describe("roles in a data model", () => {
  it("keeps what is well-formed and names what isn't labelled", () => {
    expect(parseRoles({ cook: { label: "Cook", join: "given", grantedBy: ["manager", "nobody"] }, manager: {}, parkingGuard: { join: "self" }, "bad name": { label: "X" } })).toEqual({
      cook: { label: "Cook", join: "given", grantedBy: ["manager"] },
      manager: { label: "Manager", join: "given" },
      parkingGuard: { label: "Parking guard", join: "self" },
    })
    expect(parseRoles([])).toBeUndefined()
  })

  it("never lets a role anyone may take give another", () => {
    const roles: Record<string, AppRole> = { driver: { label: "Driver", join: "self" }, admin: { label: "Admin", join: "given", grantedBy: ["driver"] } }
    expect(parseRoles(roles)?.admin).toEqual({ label: "Admin", join: "given" })
    expect(roleProblems(roles)).toEqual([{ role: "admin", problem: expect.stringContaining("anyone could give themselves") }])
  })

  it("adds a role a rule names but nobody declared, as one that has to be given", () => {
    expect(model().roles).toEqual({ cook: { label: "Cook", join: "given" } })
    expect(model(undefined, "shared").roles).toBeUndefined()
  })
})

describe("a role's access rule", () => {
  it("drops the creator on create, where that is everyone", () => {
    const access = model(undefined, { ...COOK_RULES, create: { role: "cook", owner: true } }).collections[0].access as Exclude<AccessSetting, string>
    expect(access.create).toEqual({ role: ["cook"] })
    expect(ruleProblem({ role: "cook", owner: true }, "create", "orders", [])).toContain("everyone who is signed in")
  })

  it("reads as words", () => {
    expect(describeRule({ role: ["cook", "rider"], owner: true })).toBe("creator or role cook or rider")
  })
})

describe("telling people with a role", () => {
  const rule = { on: "create" as const, to: ["role:cook"], title: "New order: {dish}" }
  const problems = (access: AccessSetting) => {
    const c = { name: "orders", fields: [{ name: "dish", type: "string" as const }], access }
    return notifyRuleProblems(rule, c, [c])
  }

  it("needs them to be allowed to read what the text shows", () => {
    expect(problems({ read: { role: "cook" }, create: "signedIn", update: "owner", delete: "owner" })).toEqual([])
    expect(problems("private")).toEqual([expect.stringContaining("isn't allowed to read")])
  })
})

describe("asking before people gain something", () => {
  const before: DataModel = model({ cook: { label: "Cook", join: "given" } })

  it("says so when a role opens up or more people may give it", () => {
    expect(openedRoles(before, before)).toEqual([])
    expect(openedRoles(before, model({ cook: { label: "Cook", join: "self" } }))).toEqual(["Who can become a cook: anyone who signs in."])
    expect(openedRoles(before, model({ cook: { label: "Cook", join: "given", grantedBy: ["manager"] }, manager: { label: "Manager", join: "given" } }))).toEqual(["Who can make someone a cook: now also a manager."])
  })

  it("says so when a collection lets a role in", () => {
    expect(openedAccess(model(undefined, "private").collections, before.collections)).toContain("Who can see orders: now only the person who added them. After this, the person who added them, and people with the role cook.")
  })

  it("says how each role is got", () => {
    const roles = parseRoles({ guard: { label: "Guard", grantedBy: ["secretary"] }, secretary: {}, resident: { join: "self" } })!
    expect(Object.values(roles).map((r) => describeJoining(r, roles))).toEqual(["given by you, or in the app by a secretary", "given by you", "anyone can choose it in the app"])
  })
})
