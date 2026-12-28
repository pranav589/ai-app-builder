import { describe, expect, it } from "vitest"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { runAppOp, type OpContext } from "../app-ops"
import type { AppRecord, AppServices } from "../contract"
import { memoryServices } from "../memory"

// Members-only rules end to end: the real dispatcher over the in-memory provider, with two people signed in.

const MEMBER = { member: "memberships.group" }
const col = (name: string, fields: unknown[], access: unknown, extra: Record<string, unknown> = {}) => ({ name, label: name, fields, seed: [], access, ...extra })
const model = normalizeDataModel(
  {
    collections: [
      col("groups", [{ name: "title", type: "string" }], { read: MEMBER, create: "signedIn", update: "owner", delete: "owner" }),
      col("memberships", [{ name: "group", type: "relation", to: "groups", onDelete: "cascade" }], { read: MEMBER, create: "signedIn", update: "none", delete: "owner" }, { unique: [["group", "ownerId"]] }),
      col("messages", [{ name: "text", type: "string" }, { name: "group", type: "relation", to: "groups", onDelete: "cascade" }], { read: MEMBER, create: MEMBER, update: "owner", delete: "owner" }),
    ],
    settings: {},
    user: { name: "A", email: "a@b.c" },
  },
  "h"
)

const users: Record<string, { id: string; name: string; email: string }> = { ta: { id: "ua", name: "Ann", email: "a@x.y" }, tb: { id: "ub", name: "Bo", email: "b@x.y" } }

function setup() {
  const base = memoryServices({ collections: {}, settings: {}, user: null }, model)
  const services: AppServices = { ...base, auth: { ...base.auth, current: async (t: string) => users[t] ?? null } }
  const op = (session: string, body: Record<string, unknown>) => runAppOp({ services, model, session, declaredOnly: true } satisfies OpContext, body)
  return { op }
}

async function bookClub() {
  const { op } = setup()
  const group = (await op("ta", { op: "insert", collection: "groups", values: { title: "Book club" } })) as AppRecord
  await op("ta", { op: "insert", collection: "memberships", values: { group: group.id } })
  await op("ta", { op: "insert", collection: "messages", values: { text: "hi all", group: group.id } })
  return { op, group: String(group.id) }
}

describe("members-only access", () => {
  it("keeps the model's member rules when they resolve", () => {
    expect(model.collections.find((c) => c.name === "messages")?.access).toMatchObject({ read: MEMBER, create: MEMBER })
  })

  it("hides a group and its messages from someone who hasn't joined", async () => {
    const { op, group } = await bookClub()
    expect(await op("tb", { op: "list", collection: "groups" })).toEqual([])
    expect(await op("tb", { op: "list", collection: "messages" })).toEqual([])
    expect(await op("tb", { op: "get", collection: "groups", id: group })).toBeNull()
    expect(((await op("tb", { op: "query", collection: "messages" })) as { items: unknown[] }).items).toEqual([])
    await expect(op("", { op: "list", collection: "messages" })).rejects.toMatchObject({ status: 401 })
  })

  it("lets only members post into a group, and never into another one", async () => {
    const { op, group } = await bookClub()
    await expect(op("tb", { op: "insert", collection: "messages", values: { text: "let me in", group } })).rejects.toMatchObject({ status: 403 })
    await expect(op("tb", { op: "insert", collection: "messages", values: { text: "no group" } })).rejects.toMatchObject({ status: 403 })
    const theirs = (await op("tb", { op: "insert", collection: "groups", values: { title: "Bo's" } })) as AppRecord
    const mine = (await op("ta", { op: "list", collection: "messages" })) as AppRecord[]
    await expect(op("ta", { op: "update", collection: "messages", id: mine[0].id, patch: { group: theirs.id } })).rejects.toMatchObject({ status: 403 })
  })

  it("lets someone who joins read and post", async () => {
    const { op, group } = await bookClub()
    await op("tb", { op: "insert", collection: "memberships", values: { group } })
    expect(((await op("tb", { op: "list", collection: "groups" })) as AppRecord[]).map((g) => g.title)).toEqual(["Book club"])
    expect(await op("tb", { op: "list", collection: "memberships" })).toHaveLength(2)
    await op("tb", { op: "insert", collection: "messages", values: { text: "hello", group } })
    expect(((await op("ta", { op: "list", collection: "messages" })) as AppRecord[]).map((m) => m.text).sort()).toEqual(["hello", "hi all"])
  })

  it("shows a new group to its creator before they join", async () => {
    const { op } = setup()
    await op("ta", { op: "insert", collection: "groups", values: { title: "Fresh" } })
    expect(await op("ta", { op: "list", collection: "groups" })).toHaveLength(1)
  })
})

describe("records between two parties", () => {
  const PARTY = { party: "book" }
  const lending = normalizeDataModel(
    {
      collections: [
        col("books", [{ name: "title", type: "string" }], "shared"),
        col("loans", [{ name: "status", type: "string" }, { name: "book", type: "relation", to: "books", onDelete: "cascade" }], { read: PARTY, create: "signedIn", update: PARTY, delete: "owner" }),
      ],
      settings: {},
      user: { name: "A", email: "a@b.c" },
    },
    "h"
  )

  async function lent() {
    const base = memoryServices({ collections: {}, settings: {}, user: null }, lending)
    const services: AppServices = { ...base, auth: { ...base.auth, current: async (t: string) => users[t] ?? null } }
    const op = (session: string, body: Record<string, unknown>) => runAppOp({ services, model: lending, session, declaredOnly: true } satisfies OpContext, body)
    const book = (await op("ta", { op: "insert", collection: "books", values: { title: "Dune" } })) as AppRecord
    const loan = (await op("tb", { op: "insert", collection: "loans", values: { status: "pending", book: book.id } })) as AppRecord
    await op("ta", { op: "insert", collection: "loans", values: { status: "own copy", book: book.id } })
    return { op, loan: String(loan.id) }
  }

  it("keeps a party rule that names a relation, and turns one that doesn't into owner-only", () => {
    expect(lending.collections[1].access).toMatchObject({ read: PARTY, update: PARTY })
    const bad = normalizeDataModel({ collections: [col("loans", [{ name: "status", type: "string" }], { read: { party: "status" }, create: { party: "status" }, update: "owner", delete: "owner" })], settings: {}, user: { name: "A", email: "a@b.c" } }, "h")
    expect(bad.collections[0].access).toMatchObject({ read: "owner", create: "owner" })
  })

  it("lets the book's owner see and answer a request someone else made, and nobody else", async () => {
    const { op, loan } = await lent()
    expect(((await op("ta", { op: "list", collection: "loans" })) as AppRecord[]).map((l) => l.status).sort()).toEqual(["own copy", "pending"])
    expect(((await op("tb", { op: "list", collection: "loans" })) as AppRecord[]).map((l) => l.status)).toEqual(["pending"])
    await op("ta", { op: "update", collection: "loans", id: loan, patch: { status: "accepted" } })
    expect(((await op("tb", { op: "get", collection: "loans", id: loan })) as AppRecord).status).toBe("accepted")
    await expect(op("ta", { op: "remove", collection: "loans", id: loan })).rejects.toBeDefined()
  })
})
