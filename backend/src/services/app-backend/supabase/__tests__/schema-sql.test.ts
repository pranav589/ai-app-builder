import { PGlite } from "@electric-sql/pglite"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import type { AccessSetting, DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
import { beforeAll, describe, expect, it } from "vitest"
import { seedEmpty, effectiveFields } from "../../postgres-data/data"
import { schemaSql, storageSql } from "../schema-sql"
import { ALICE, BOB, SUPABASE } from "./supabase-database"

// The policies are the only thing protecting a direct-client app's data, so they are exercised on a real Postgres,
// as the two roles Supabase runs client requests under.

const collection = (name: string, access: AccessSetting | undefined, extra: Partial<DataCollection> = {}): DataCollection => ({
  name,
  label: name,
  fields: [{ name: "title", type: "string" }],
  seed: [],
  ...(access ? { access } : {}),
  ...extra,
})

const MEMBER = { member: "memberships.group" }
const PARTY = { party: "book" }

const model = (collections: DataCollection[]): DataModel => ({ collections, settings: {}, user: { name: "A", email: "a@example.com" }, hash: "h" })

const APP = model([
  collection("posts", "shared", { derived: { likeCount: { count: "likes.post" }, liked: { exists: "likes.post", by: "owner" } } }),
  collection("likes", "shared", { fields: [{ name: "post", type: "relation", to: "posts", onDelete: "cascade" }], unique: [["post", "ownerId"]] }),
  collection("diary", "private"),
  collection("wall", "open"),
  collection("notices", { read: "public", create: "none", update: "none", delete: "none" }),
  collection("order", "open", { fields: [{ name: "user", type: "number" }] }),
  collection("groups", { read: MEMBER, create: "signedIn", update: "owner", delete: "owner" }),
  collection("memberships", { read: MEMBER, create: "signedIn", update: "none", delete: "owner" }, { fields: [{ name: "group", type: "relation", to: "groups", onDelete: "cascade" }], unique: [["group", "ownerId"]] }),
  collection("messages", { read: MEMBER, create: MEMBER, update: "owner", delete: "owner" }, { fields: [{ name: "text", type: "string" }, { name: "group", type: "relation", to: "groups", onDelete: "cascade" }] }),
  collection("books", "shared"),
  collection("loans", { read: PARTY, create: "signedIn", update: PARTY, delete: "owner" }, { fields: [{ name: "status", type: "string" }, { name: "book", type: "relation", to: "books", onDelete: "cascade" }] }),
])

let db: PGlite

/** Runs `sql` as a client request would: a visitor when `user` is null. */
async function as<T = Record<string, unknown>>(user: string | null, sql: string): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claims', '${user ? JSON.stringify({ sub: user }) : ""}', false); set role ${user ? "authenticated" : "anon"};`)
  try {
    return (await db.query<T>(sql)).rows
  } finally {
    await db.exec("reset role;")
  }
}

const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/permission denied|row-level security/)

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE)
  await db.exec(schemaSql(APP))
  await db.exec(storageSql(APP))
}, 120_000)

describe("private records", () => {
  beforeAll(async () => {
    await as(ALICE, "insert into diary (title) values ('secret')")
  })

  it("stamps the signed-in user as owner", async () => {
    expect((await db.query<{ owner_id: string }>("select owner_id from diary")).rows).toEqual([{ owner_id: ALICE }])
  })

  it("shows them to their owner only", async () => {
    expect(await as(ALICE, "select title from diary")).toHaveLength(1)
    expect(await as(BOB, "select title from diary")).toHaveLength(0)
    expect(await as(null, "select title from diary")).toHaveLength(0)
  })

  it("lets nobody else change or delete them", async () => {
    expect(await as(BOB, "update diary set title = 'x' returning id")).toHaveLength(0)
    expect(await as(BOB, "delete from diary returning id")).toHaveLength(0)
    expect(await as(null, "delete from diary returning id")).toHaveLength(0)
    expect(await as(ALICE, "update diary set title = 'mine' returning updated_at")).toEqual([{ updated_at: expect.any(Date) }])
  })

  it("refuses a visitor's insert", async () => {
    await denied(as(null, "insert into diary (title) values ('x')"))
  })
})

describe("what a client may never write", () => {
  it("can't claim another owner, or choose a record's id or dates", async () => {
    await denied(as(BOB, `insert into diary (title, owner_id) values ('x', '${ALICE}')`))
    await denied(as(BOB, "insert into diary (title, id) values ('x', 'chosen')"))
    await denied(as(ALICE, `update diary set owner_id = '${BOB}'`))
    await denied(as(ALICE, "update diary set created_at = now()"))
    await denied(as(BOB, "truncate diary"))
  })
})

describe("shared records", () => {
  it("everyone reads, signed-in people create, only the creator changes", async () => {
    await denied(as(null, "insert into posts (title) values ('x')"))
    await as(ALICE, "insert into posts (title) values ('hello')")
    expect(await as(null, "select title from posts")).toEqual([{ title: "hello" }])
    expect(await as(BOB, "update posts set title = 'hacked' returning id")).toHaveLength(0)
    expect(await as(BOB, "delete from posts returning id")).toHaveLength(0)
  })

  it("answers computed fields as columns, per reader", async () => {
    await as(BOB, `insert into likes (post) select id from posts`)
    const read = `select posts."likeCount" as n, posts."liked" as liked from posts`
    expect(await as(BOB, read)).toEqual([{ n: 1, liked: true }])
    expect(await as(ALICE, read)).toEqual([{ n: 1, liked: false }])
    expect(await as(null, read)).toEqual([{ n: 1, liked: false }])
  })

  it("keeps a unique set and a relation", async () => {
    await expect(as(BOB, `insert into likes (post) select id from posts`)).rejects.toThrow(/duplicate key/)
    await expect(as(BOB, `insert into likes (post) values ('nowhere')`)).rejects.toThrow(/foreign key/)
  })
})

describe("other rules", () => {
  it("open collections take visitors, and reserved words work as names", async () => {
    await as(null, "insert into wall (title) values ('hi')")
    expect(await as(null, "update wall set title = 'yo' returning id")).toHaveLength(1)
    await as(null, `insert into "order" ("user") values (3)`)
    expect(await as(null, "delete from wall returning id")).toHaveLength(1)
  })

  it("a collection nobody may write is read only", async () => {
    await db.exec("insert into notices (title) values ('closed monday')")
    expect(await as(null, "select title from notices")).toHaveLength(1)
    await denied(as(ALICE, "insert into notices (title) values ('x')"))
    expect(await as(ALICE, "delete from notices returning id")).toHaveLength(0)
  })

  it("deleting a user takes their records with them", async () => {
    await db.exec(`delete from auth.users where id = '${BOB}'`)
    expect((await db.query("select 1 from likes")).rows).toHaveLength(0)
    await db.exec(`insert into auth.users values ('${BOB}')`)
  })
})

describe("members-only records", () => {
  let group = ""
  beforeAll(async () => {
    // Reading it back straight away works before joining: its creator keeps it.
    ;[{ id: group }] = await as<{ id: string }>(ALICE, "insert into groups (title) values ('book club') returning id")
    await as(ALICE, `insert into memberships ("group") values ('${group}')`)
    await as(ALICE, `insert into messages (text, "group") values ('hi all', '${group}')`)
  })

  it("hides the group, its messages and its members from people who haven't joined", async () => {
    expect(await as(BOB, "select id from groups")).toHaveLength(0)
    expect(await as(BOB, "select id from messages")).toHaveLength(0)
    expect(await as(BOB, "select id from memberships")).toHaveLength(0)
    expect(await as(null, "select id from messages")).toHaveLength(0)
  })

  it("lets only members post into it", async () => {
    await denied(as(BOB, `insert into messages (text, "group") values ('let me in', '${group}')`))
    await denied(as(null, `insert into messages (text, "group") values ('x', '${group}')`))
  })

  it("lets someone who joins see and post, without being able to change others' messages", async () => {
    await as(BOB, `insert into memberships ("group") values ('${group}')`)
    expect(await as(BOB, "select title from groups")).toEqual([{ title: "book club" }])
    expect(await as(BOB, "select text from messages")).toEqual([{ text: "hi all" }])
    expect(await as(BOB, "select id from memberships")).toHaveLength(2)
    await as(BOB, `insert into messages (text, "group") values ('hello', '${group}')`)
    expect(await as(ALICE, "select text from messages order by created_at")).toEqual([{ text: "hi all" }, { text: "hello" }])
    expect(await as(BOB, "update messages set text = 'edited' where text = 'hi all' returning id")).toHaveLength(0)
    expect(await as(BOB, "update groups set title = 'mine' returning id")).toHaveLength(0)
  })

  it("can't add someone else to a group, or move a message into another group", async () => {
    await denied(as(BOB, `insert into memberships ("group", owner_id) values ('${group}', '${ALICE}')`))
    const [{ id: other }] = await as<{ id: string }>(BOB, "insert into groups (title) values ('elsewhere') returning id")
    await denied(as(ALICE, `update messages set "group" = '${other}' where text = 'hi all'`))
    expect(await as(ALICE, "update messages set text = 'hi everyone' where text = 'hi all' returning id")).toHaveLength(1)
  })
})

describe("records between two parties", () => {
  let alices = ""
  beforeAll(async () => {
    ;[{ id: alices }] = await as<{ id: string }>(ALICE, "insert into books (title) values ('Dune') returning id")
    await as(BOB, `insert into loans (status, book) values ('pending', '${alices}')`)
    await as(ALICE, `insert into loans (status, book) values ('own copy', '${alices}')`)
  })

  it("shows a request to whoever made it and to the owner of the record it is about, and to nobody else", async () => {
    expect(await as(ALICE, "select status from loans order by created_at")).toEqual([{ status: "pending" }, { status: "own copy" }])
    expect(await as(BOB, "select status from loans")).toEqual([{ status: "pending" }])
    expect(await as(null, "select status from loans")).toHaveLength(0)
  })

  it("lets the owner of the record answer it, but only the creator delete it", async () => {
    expect(await as(ALICE, "update loans set status = 'accepted' where status = 'pending' returning id")).toHaveLength(1)
    expect(await as(BOB, "update loans set status = 'mine' where status = 'own copy' returning id")).toHaveLength(0)
    expect(await as(ALICE, "delete from loans where status = 'accepted' returning id")).toHaveLength(0)
    expect(await as(BOB, "delete from loans where status = 'accepted' returning id")).toHaveLength(1)
  })
})

describe("uploads", () => {
  const put = (user: string | null, name: string) => as(user, `insert into storage.objects (bucket_id, name) values ('app-files', '${name}')`)

  it("go only into the signed-in user's own folder", async () => {
    await put(ALICE, `${ALICE}/a.jpg`)
    await denied(put(BOB, `${ALICE}/b.jpg`))
    await denied(put(null, "public/c.jpg"))
    // delete-account lists one folder, so nothing may hide in a deeper one.
    await denied(put(ALICE, `${ALICE}/deep/d.jpg`))
  })
})

describe("running it again", () => {
  it("is safe, and applies a changed rule", async () => {
    await db.exec(schemaSql(APP))
    const locked = model(APP.collections.map((c) => (c.name === "wall" ? { ...c, access: "private" as const } : c)))
    await db.exec(schemaSql(locked))
    await denied(as(null, "insert into wall (title) values ('x')"))
  }, 60_000)

  it("stores sample locations and JSON as what they are, and repairs locations stored as text without telling anyone", async () => {
    const spots = collection("spots", "open", { fields: [{ name: "at", type: "location" }, { name: "more", type: "json" }, { name: "tags", type: "list" }] })
    await db.exec(schemaSql(model([spots])))
    // The server's driver encodes every value of a jsonb parameter, text included; this stand-in does the same.
    const encodes = { serializers: { 3802: (v: unknown) => JSON.stringify(v) } }
    const sql = { json: (v: unknown) => v, unsafe: async (q: string, params?: unknown[]) => (await db.query(q, params, encodes)).rows } as unknown as Parameters<typeof seedEmpty>[0]
    await seedEmpty(sql, [{ table: 'public."spots"', fields: effectiveFields(spots.fields), seed: [{ id: "s1", at: { lat: 1, lng: 2 }, more: { a: [1] }, tags: ["x", "y"] }] }])
    const read = () => as<{ at: unknown }>(null, "select at, more, tags from spots")
    expect(await read()).toEqual([{ at: { lat: 1, lng: 2 }, more: { a: [1] }, tags: ["x", "y"] }])

    await db.exec(`update spots set at = to_jsonb('{"lat":3,"lng":4}'::text), updated_at = null; update spots set updated_at = null`)
    const [before] = await as<{ updated_at: Date }>(null, "select updated_at from spots")
    await db.exec(schemaSql(model([spots])))
    expect((await read())[0].at).toEqual({ lat: 3, lng: 4 })
    expect(await as(null, "select updated_at from spots")).toEqual([before])
    await as(null, "update spots set tags = '{z}'")
    expect(await as(null, "select updated_at from spots")).not.toEqual([before])
  }, 60_000)

  it("gives the records already there an empty value for a field added later", async () => {
    await db.exec(schemaSql(model([collection("recipes", "open")])))
    await as(null, "insert into recipes (title) values ('Soup'), ('Stew')")
    const fields: DataCollection["fields"] = [
      { name: "title", type: "string" },
      { name: "tags", type: "list" },
      { name: "note", type: "text" },
      { name: "minutes", type: "number" },
      { name: "pinned", type: "boolean" },
      { name: "level", type: "enum", options: ["Cook's choice", "Hard"] },
      { name: "cookedAt", type: "datetime" },
      { name: "code", type: "string" },
    ]
    await db.exec(schemaSql(model([collection("recipes", "open", { fields, unique: [["code"]] })])))
    const empty = { tags: [], note: "", minutes: "0", pinned: false, level: "Cook's choice", cookedAt: null, code: null }
    expect(await as(null, 'select title, tags, note, minutes, pinned, level, "cookedAt", code from recipes order by title')).toEqual([{ title: "Soup", ...empty }, { title: "Stew", ...empty }])
    await as(null, "insert into recipes (title, code) values ('A', 'x')")
    await expect(as(null, "insert into recipes (title, code) values ('B', 'x')")).rejects.toThrow()
  }, 60_000)

  it("converts a table from the proxied layout in place", async () => {
    await db.exec(`create table app_c_notes (id text primary key, created_at timestamptz not null default now(), updated_at timestamptz, owner_id text, extra jsonb not null default '{}'::jsonb, title text);
      insert into app_c_notes (id, owner_id, title) values ('seed-1', null, 'sample'), ('r1', '${ALICE}', 'hers'), ('r2', 'local-user', 'stray');`)
    await db.exec(schemaSql(model([collection("notes", "private")]), "app_c_"))
    expect(await as(ALICE, "select id from app_c_notes")).toEqual([{ id: "r1" }])
    expect(await as(BOB, "select id from app_c_notes")).toEqual([])
  }, 60_000)
})

describe("a request the planner gave the wrong rule", () => {
  const swaps = (access: string) =>
    normalizeDataModel(
      {
        collections: [
          { name: `tools_${access}`, access: "shared", fields: [{ name: "title", type: "string" }] },
          { name: `swaps_${access}`, access, fields: [{ name: "status", type: "enum", options: ["pending", "accepted", "declined"] }, { name: "tool", type: "relation", to: `tools_${access}` }] },
        ],
      },
      "h",
    )

  it.each(["shared", "private"])("can be accepted by the owner of the record it is about (%s)", async (access) => {
    const carol = "33333333-3333-4333-8333-333333333333"
    await db.exec(`insert into auth.users values ('${carol}', '{}') on conflict do nothing`)
    await db.exec(schemaSql(swaps(access)))
    const [{ id }] = await as<{ id: string }>(ALICE, `insert into tools_${access} (title) values ('Drill') returning id`)
    await as(BOB, `insert into swaps_${access} (status, tool) values ('pending', '${id}')`)
    const accept = `update swaps_${access} set status = 'accepted' returning status`
    expect(await as(carol, accept)).toEqual([])
    expect(await as(ALICE, accept)).toEqual([{ status: "accepted" }])
    const read = `select status from swaps_${access}`
    expect(await as(BOB, read)).toEqual([{ status: "accepted" }])
    expect(await as(carol, read)).toHaveLength(access === "shared" ? 1 : 0)
  })
})
