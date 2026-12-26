import { PGlite, type Transaction } from "@electric-sql/pglite"
import type { DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { SUPABASE } from "./supabase-database"

const held = vi.hoisted(() => ({ db: null as unknown as PGlite }))

/** The few calls syncSchema makes on a postgres.js connection, answered by an in-process Postgres. */
const over = (tx: Transaction) =>
  Object.assign(async (text: TemplateStringsArray) => (await tx.query(text.join(""))).rows, {
    unsafe: async (text: string, params?: unknown[]) => (params ? (await tx.query(text, params)).rows : ((await tx.exec(text)).at(-1)?.rows ?? [])),
    json: (v: unknown) => JSON.stringify(v),
  })
vi.mock("../../postgres-data/pool", () => ({
  withDirect: (_env: unknown, fn: (sql: unknown) => unknown) => fn({ begin: (run: (tx: unknown) => Promise<unknown>) => held.db.transaction((tx) => run(over(tx))) }),
  appSql: vi.fn(),
}))

const { syncSchema } = await import("../sync")

const collection = (name: string, fields: DataCollection["fields"], seed: Record<string, unknown>[]): DataCollection => ({ name, label: name, access: "private", fields, seed })
const model = (...extra: DataCollection[]): DataModel => ({
  hash: "h",
  settings: {},
  user: { name: "", email: "" },
  collections: [
    collection("items", [{ name: "title", type: "string" }, { name: "list", type: "relation", to: "lists" }], [{ id: "i1", title: "one", list: "l1" }]),
    collection("lists", [{ name: "title", type: "string" }], [{ id: "l1", title: "L" }]),
    ...extra,
  ],
})
const sync = (m: DataModel) => syncSchema({}, m, { direct: true })
const count = async (table: string) => (await held.db.query<{ n: number }>(`select count(*)::int as n from ${table}`)).rows[0].n

beforeAll(async () => {
  held.db = await PGlite.create()
  await held.db.exec(SUPABASE)
  await sync(model())
}, 120_000)

describe("syncSchema", () => {
  it("fills the tables it makes with sample records", async () => {
    expect([await count("items"), await count("lists")]).toEqual([1, 1])
  })

  it("leaves a table its users emptied empty, and seeds a new one", async () => {
    await held.db.exec("delete from items")
    await sync(model(collection("tags", [{ name: "title", type: "string" }], [{ id: "t1", title: "T" }])))
    expect([await count("items"), await count("tags")]).toEqual([0, 1])
  }, 60_000)

  it("makes and seeds a relation to its own collection and two collections pointing at each other", async () => {
    const comments = collection("comments", [{ name: "text", type: "string" }, { name: "parent", type: "relation", to: "comments", onDelete: "cascade" }], [
      { id: "c2", text: "reply", parent: "c1" },
      { id: "c1", text: "top" },
    ])
    const teams = collection("teams", [{ name: "lead", type: "relation", to: "people" }], [{ id: "t1", lead: "p1" }])
    const people = collection("people", [{ name: "team", type: "relation", to: "teams" }], [{ id: "p1", team: "t1" }])
    await sync(model(comments, teams, people))
    expect((await held.db.query("select id, parent from comments order by id")).rows).toEqual([{ id: "c1", parent: null }, { id: "c2", parent: "c1" }])
    expect((await held.db.query("select lead from teams")).rows).toEqual([{ lead: "p1" }])
    expect((await held.db.query("select team from people")).rows).toEqual([{ team: "t1" }])
    await held.db.exec("delete from comments where id = 'c1'")
    expect(await count("comments")).toBe(0)
  }, 60_000)

  it("stores a datetime, a list, a location and a JSON value in real columns", async () => {
    const events = collection(
      "events",
      [
        { name: "startsAt", type: "datetime" },
        { name: "tags", type: "list" },
        { name: "venue", type: "location" },
        { name: "options", type: "json" },
      ],
      [{ id: "e1", startsAt: "2026-12-31T20:30:00Z", tags: ["jazz", 'say "hi"', "back\\slash"], venue: { lat: 41.88, lng: -87.66 }, options: { seats: [1, 2], vip: true } }]
    )
    await sync(model(events))
    const types = (await held.db.query<{ column_name: string; data_type: string }>("select column_name, data_type from information_schema.columns where table_name = 'events' and column_name in ('startsAt', 'tags', 'venue', 'options') order by column_name")).rows
    expect(types.map((t) => t.data_type)).toEqual(["jsonb", "timestamp with time zone", "ARRAY", "jsonb"])
    const [row] = (await held.db.query<Record<string, unknown>>(`select "startsAt", tags, venue, options from events`)).rows
    expect((row.startsAt as Date).toISOString()).toBe("2026-12-31T20:30:00.000Z")
    expect(row.tags).toEqual(["jazz", 'say "hi"', "back\\slash"])
    expect(row.venue).toEqual({ lat: 41.88, lng: -87.66 })
    expect(row.options).toEqual({ seats: [1, 2], vip: true })
  }, 60_000)

  it("undoes everything when it fails partway, so a retry starts clean", async () => {
    const notes = (list: string) => model(collection("notes", [{ name: "list", type: "relation", to: "lists" }], [{ id: "n1", list }]))
    await expect(sync(notes("nowhere"))).rejects.toThrow(/foreign key/)
    expect((await held.db.query("select 1 from pg_tables where tablename = 'notes'")).rows).toHaveLength(0)
    await sync(notes("l1"))
    expect(await count("notes")).toBe(1)
  }, 60_000)
})
