import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { MAX_ROOMS, roomProblem } from "@app/shared/app-runtime/room-rule"

const col = (name: string, room: unknown, more: object = {}) => ({ name, label: name, fields: [{ name: "text", type: "string" }], seed: [], room, ...more })
const kept = (...collections: object[]) => normalizeDataModel({ collections }, "h").collections.map((c) => c.room)

describe("rooms", () => {
  it("keeps the parts that make sense and drops the rest", () => {
    expect(kept(col("groups", { typing: true, presence: "yes", events: { move: { x: "number" }, bad: { x: "date" }, worse: 3 } }))).toEqual([{ typing: true, events: { move: { x: "number" } } }])
    expect(kept(col("groups", {}), col("teams", "yes"))).toEqual([undefined, undefined])
  })

  it("has no room where nobody else can be", () => {
    expect(kept(col("notes", { presence: true }, { access: "private" }))).toEqual([undefined])
    expect(roomProblem({ name: "orders", room: { typing: true }, access: { read: { party: "shop" }, create: "signedIn", update: { party: "shop" }, delete: "owner" } })).toBeNull()
  })

  it("refuses names the app can't use", () => {
    expect(roomProblem({ name: "games", room: { events: { typing: { on: "boolean" } } } })).toContain('"typing": true')
    expect(roomProblem({ name: "games", room: { events: { "next move": {} } } })).toContain("camelCase")
    expect(roomProblem({ name: "games", room: { events: { constructor: {} } } })).toContain("can't be used")
  })

  it("keeps only the first few", () => {
    expect(kept(...["a", "b", "c"].map((n) => col(`${n}list`, { presence: true }))).filter(Boolean)).toHaveLength(MAX_ROOMS)
  })
})
