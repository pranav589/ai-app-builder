import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { liveProblem, MAX_LIVE, withLiveMembers } from "@app/shared/app-runtime/live-rule"

const live = (name: string, more: object = {}) => ({ name, label: name, fields: [{ name: "text", type: "string" }], seed: [], live: true, ...more })
const kept = (collections: object[]) => normalizeDataModel({ collections }, "h").collections.flatMap((c) => (c.live ? [c.name] : []))

describe("live collections", () => {
  it("keeps live where others' changes can show, and drops it on a person's own records", () => {
    expect(kept([live("messages", { access: "shared" }), live("notes", { access: "private" }), live("board")])).toEqual(["messages", "board"])
    expect(kept([live("messages", { live: "yes" })])).toEqual([])
  })

  it("allows a private collection the app's server changes, or that the other party updates", () => {
    expect(liveProblem({ name: "tasks", access: "private", schedule: [{ at: { field: "createdAt" }, delete: true }] })).toBeNull()
    expect(liveProblem({ name: "orders", access: { read: { party: "shop" }, create: "signedIn", update: { party: "shop" }, delete: "owner" } })).toBeNull()
    expect(liveProblem({ name: "secrets", access: { read: "none", create: "public", update: "none", delete: "none" } })).toContain("Nobody can read")
  })

  it("shows people arriving in a group its members follow live, when members may see each other", () => {
    const member = { member: "memberships.game" }
    const rules = { read: member, create: "signedIn", update: "owner", delete: "owner" }
    const game = (access: unknown, more: object) =>
      withLiveMembers(
        normalizeDataModel({ collections: [
          { ...live("games", { access: rules }), live: undefined, ...more },
          { ...live("memberships", { access, fields: [{ name: "game", type: "relation", to: "games" }] }), live: undefined },
        ] }, "h").collections
      ).flatMap((c) => (c.live ? [c.name] : []))
    expect(game(rules, { live: true })).toEqual(["games", "memberships"])
    expect(game(rules, { room: { presence: true } })).toEqual(["memberships"])
    expect(game("private", { live: true })).toEqual(["games"])
    expect(game(rules, {})).toEqual([])
  })

  it("keeps only the first few", () => {
    const many = Array.from({ length: MAX_LIVE + 2 }, (_, i) => live(`list${String.fromCharCode(97 + i)}`))
    expect(kept(many)).toEqual(many.slice(0, MAX_LIVE).map((c) => c.name))
  })
})
