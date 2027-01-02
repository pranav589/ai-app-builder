import { PGlite } from "@electric-sql/pglite"
import type { AccessSetting, DataCollection, DataField, DataModel, NotifyRule } from "@app/shared/app-runtime/data-model-types"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { schemaSql } from "../schema-sql"
import { ALICE, BOB, SUPABASE } from "./supabase-database"

// Run on a real Postgres with a stand-in for pg_net that keeps what would have been sent.

const CARA = "33333333-3333-4333-8333-333333333333"
const PG_NET = `
create schema net;
create table net.sent (id bigint generated always as identity primary key, url text, body jsonb);
create table net._http_response (id bigint, status_code int, content text, error_msg text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.sent (url, body) values (url, body) returning id $$;
insert into auth.users values ('${CARA}', '{}');`

const relation = (name: string, to: string): DataField => ({ name, type: "relation", to, onDelete: "cascade" })
const collection = (name: string, access: AccessSetting, fields: DataField[], notify?: NotifyRule[], unique?: string[][]): DataCollection => ({
  name,
  label: name,
  fields,
  seed: [],
  access,
  ...(notify ? { notify } : {}),
  ...(unique ? { unique } : {}),
})
const model = (collections: DataCollection[]): DataModel => ({ collections, settings: {}, user: { name: "A", email: "a@example.com" }, hash: "h" })

const APP = model([
  collection("photos", "shared", [{ name: "caption", type: "string" }]),
  collection("profiles", "shared", [{ name: "bio", type: "string" }]),
  collection("likes", "shared", [relation("photo", "photos")], [{ on: "create", to: ["photo.ownerId"], title: "{actor} liked your photo", opens: "photo-detail", openId: "photo" }], [["photo", "ownerId"]]),
  collection("swipes", "shared", [relation("profile", "profiles"), { name: "liked", type: "boolean" }], [{ on: "create", to: ["profile.ownerId"], when: { field: "liked", becomes: true, mutual: true }, title: "It's a match!" }]),
  collection("chats", "shared", [relation("with", "profiles")]),
  collection("messages", "shared", [relation("chat", "chats"), { name: "text", type: "text" }], [{ on: "create", to: ["chat.ownerId", "chat.with.ownerId"], title: "{actor}", body: "{text}", opens: "chat", openId: "chat" }]),
  collection("groups", { read: { member: "memberships.group" }, create: "signedIn", update: "owner", delete: "owner" }, [{ name: "name", type: "string" }]),
  collection("memberships", "private", [relation("group", "groups")], undefined, [["group", "ownerId"]]),
  collection("posts", { read: { member: "memberships.group" }, create: { member: "memberships.group" }, update: "owner", delete: "owner" }, [relation("group", "groups"), { name: "text", type: "text" }], [{ on: "create", to: ["members"], title: "{actor}", body: "{text}", opens: "group", openId: "group" }]),
  collection("bookings", { read: "owner", create: "signedIn", update: "signedIn", delete: "owner" }, [{ name: "status", type: "enum", options: ["pending", "confirmed", "cancelled"] }, { name: "note", type: "string" }], [
    { on: "update", to: ["ownerId"], when: { field: "status" }, title: "Your booking is {status}", opens: "booking" },
  ]),
])

let db: PGlite

async function as(user: string | null, sql: string) {
  await db.exec(`select set_config('request.jwt.claims', '${user ? JSON.stringify({ sub: user }) : ""}', false); set role ${user ? "authenticated" : "anon"};`)
  try {
    return (await db.query<Record<string, string>>(sql)).rows
  } finally {
    await db.exec("reset role;")
  }
}
const add = async (user: string, table: string, values: Record<string, unknown>) =>
  (await as(user, `insert into ${table} (${Object.keys(values).map((k) => `"${k}"`).join(", ")}) values (${Object.values(values).map((v) => `'${v}'`).join(", ")}) returning id`))[0].id
const token = (name: string) => `ExponentPushToken[${name}]`
const register = (user: string | null, name: string, project = "tendril", preview = "proj-1") => as(user, `select app_push_register('${token(name)}', 'android', '${project}', '${preview}')`)

type Message = { to: string; title: string; body?: string; data: Record<string, string> }
const sent = async () => (await db.query<{ body: Message[] }>("select body from net.sent order by id")).rows.map((r) => r.body)
const texts = async () => (await sent()).flat().map((m) => [m.to, m.title, ...(m.body ? [m.body] : [])])

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE + PG_NET)
  await db.exec(schemaSql(APP))
}, 120_000)

beforeEach(async () => {
  await db.exec("truncate app_push_tokens, app_push_log, net.sent, net._http_response; delete from groups; delete from photos; delete from profiles; delete from bookings;")
  await register(ALICE, "alice")
  await register(BOB, "bob")
})

describe("a like", () => {
  it("tells the photo's owner, with what a tap opens", async () => {
    const photo = await add(ALICE, "photos", { caption: "sea" })
    await add(BOB, "likes", { photo })
    expect(await sent()).toEqual([[{ to: token("alice"), title: "Bob liked your photo", sound: "default", priority: "high", data: { project: "proj-1", opens: "photo-detail", id: photo } }]])
  })

  it("on your own photo tells nobody", async () => {
    await add(ALICE, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    expect(await sent()).toEqual([])
  })

  it("taken back and given again tells them once, but another photo is news", async () => {
    const photo = await add(ALICE, "photos", { caption: "sea" })
    await add(BOB, "likes", { photo })
    await as(BOB, "delete from likes")
    await add(BOB, "likes", { photo })
    expect(await sent()).toHaveLength(1)
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "hill" }) })
    expect(await sent()).toHaveLength(2)
  })
})

it("a match is told on the second like only, and never for a pass", async () => {
  const [alice, bob] = [await add(ALICE, "profiles", { bio: "a" }), await add(BOB, "profiles", { bio: "b" })]
  await add(ALICE, "swipes", { profile: bob, liked: false })
  await add(BOB, "swipes", { profile: alice, liked: true })
  expect(await sent()).toEqual([])
  await add(ALICE, "swipes", { profile: bob, liked: true })
  expect(await texts()).toEqual([[token("bob"), "It's a match!"]])
})

it("every message reaches the other person in the chat, whoever started it", async () => {
  const chat = await add(ALICE, "chats", { with: await add(BOB, "profiles", { bio: "b" }) })
  await add(ALICE, "messages", { chat, text: "hi" })
  await add(ALICE, "messages", { chat, text: "hi" })
  await add(BOB, "messages", { chat, text: "hey" })
  expect(await texts()).toEqual([
    [token("bob"), "Alice", "hi"],
    [token("bob"), "Alice", "hi"],
    [token("alice"), "Bob", "hey"],
  ])
})

describe("a message in a group", () => {
  it("tells every other member, and nobody outside it", async () => {
    await register(CARA, "cara")
    const [group, other] = [await add(ALICE, "groups", { name: "Trip" }), await add(CARA, "groups", { name: "Other" })]
    for (const [who, id] of [[ALICE, group], [BOB, group], [CARA, other]]) await add(who, "memberships", { group: id })
    await add(ALICE, "posts", { group, text: "hi" })
    await add(BOB, "posts", { group, text: "hey" })
    expect(await texts()).toEqual([
      [token("bob"), "Alice", "hi"],
      [token("alice"), "Bob", "hey"],
    ])
    await add(CARA, "memberships", { group })
    await add(ALICE, "posts", { group, text: "welcome" })
    expect((await texts()).slice(2).map((t) => t[0]).sort()).toEqual([token("bob"), token("cara")])
  })

  it("counts once against what its sender may cause, however many it reaches", async () => {
    await register(CARA, "cara")
    const group = await add(ALICE, "groups", { name: "Trip" })
    for (const who of [ALICE, BOB, CARA]) await add(who, "memberships", { group })
    // 150 things done, each told to two people.
    await db.exec(`insert into app_push_log (rule, actor, recipient, target) select 'x', '${ALICE}', '${ALICE}', (i / 2)::text from generate_series(0, 299) i`)
    await add(ALICE, "posts", { group, text: "hi" })
    expect(await texts()).toHaveLength(2)
  })
})

it("an update tells only about a change to its field, by anyone but the person themself", async () => {
  // Rows are found by the update only if the reader may see them, so the change comes from the database's own side, as from the creator's dashboard.
  const id = await add(ALICE, "bookings", { status: "pending", note: "x" })
  const set = (sql: string) => db.exec(`select set_config('request.jwt.claims', '', false); update bookings set ${sql} where id = '${id}'`)
  await set("note = 'y'")
  await set("status = 'pending'")
  expect(await sent()).toEqual([])
  await set("status = 'confirmed'")
  await set("status = 'cancelled'")
  await set("status = 'confirmed'")
  expect((await texts()).map((t) => t[1])).toEqual(["Your booking is confirmed", "Your booking is cancelled"])
  await as(ALICE, "update bookings set status = 'pending'")
  expect(await sent()).toHaveLength(2)
})

describe("phones", () => {
  it("in different Expo projects get separate requests, each with its own preview", async () => {
    await register(ALICE, "alice-tablet", "published", "")
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    expect((await sent()).map((r) => r.length)).toEqual([1, 1])
  })

  it("belong to whoever signed in last, and are given up after signing out", async () => {
    await register(BOB, "alice")
    expect((await db.query(`select user_id from app_push_tokens where token = '${token("alice")}'`)).rows).toEqual([{ user_id: BOB }])
    await as(null, `select app_push_unregister('${token("alice")}')`)
    expect((await db.query("select 1 from app_push_tokens")).rows).toHaveLength(1)
  })

  it("are kept to the newest ten per person", async () => {
    for (let i = 0; i < 12; i++) {
      await register(ALICE, `a${i}`)
      // The in-process database's clock ticks once a millisecond.
      await db.exec("select pg_sleep(0.003)")
    }
    const kept = (await db.query<{ token: string }>(`select token from app_push_tokens where user_id = '${ALICE}'`)).rows.map((r) => r.token)
    expect(kept).toHaveLength(10)
    expect(kept).not.toContain(token("a1"))
  })

  it("Expo says are gone are forgotten, and a broken answer does no harm", async () => {
    await register(ALICE, "gone")
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    const { id } = (await db.query<{ id: number }>("select request_id as id from app_push_log")).rows[0]
    const answer = { data: [{ status: "ok", id: "1" }, { status: "error", message: `"${token("gone")}" is not a registered push notification recipient`, details: { error: "DeviceNotRegistered" } }] }
    await db.query("insert into net._http_response values ($1, 200, $2), ($1 + 1, 400, '<html>')", [id, JSON.stringify(answer)])
    for (const caption of ["b", "c"]) await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption }) })
    expect((await sent()).map((r) => r.length)).toEqual([2, 2, 1])
    expect((await db.query("select token from app_push_tokens order by token")).rows).toEqual([{ token: token("alice") }, { token: token("bob") }])
  })

  it("that failed on the way to Expo are sent once more while still news, and a refused one never", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const like = async () => add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "x" }) })
    const lastRequest = async () => (await db.query<{ id: number }>("select max(id) as id from net.sent")).rows[0].id
    const answer = (id: number, status: number | null, error: string | null = null) => db.query("insert into net._http_response values ($1, $2, '', $3)", [id, status, error])

    await like()
    await answer(await lastRequest(), 503)
    await like()
    const [first, , retry] = await sent()
    expect(retry).toEqual(first)

    await answer(await lastRequest(), null, "Timeout of 5000 ms reached")
    await like()
    expect(await sent()).toHaveLength(4)

    await answer(await lastRequest(), 400)
    await db.exec("update app_push_log set sent_at = now() - interval '20 minutes' where request_id is not null")
    await answer((await db.query<{ id: number }>("select min(request_id) as id from app_push_log")).rows[0].id, 503)
    await like()
    expect(await sent()).toHaveLength(5)
    expect((await db.query("select count(*)::int as n from app_push_log where messages is not null")).rows).toEqual([{ n: 1 }])
  })

  it("go with the account", async () => {
    await register(CARA, "cara")
    await db.exec(`delete from auth.users where id = '${CARA}'`)
    expect((await db.query(`select 1 from app_push_tokens where user_id = '${CARA}'`)).rows).toEqual([])
    await db.exec(`insert into auth.users values ('${CARA}', '{}')`)
  })
})

describe("limits", () => {
  it("stop one person being flooded", async () => {
    await db.exec(`insert into app_push_log (rule, actor, recipient, target) select 'x', null, '${ALICE}', i::text from generate_series(1, 100) i`)
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    expect(await sent()).toEqual([])
  })

  it("stop one person notifying everybody", async () => {
    await db.exec(`insert into app_push_log (rule, actor, recipient, target) select 'x', '${BOB}', '${CARA}', i::text from generate_series(1, 200) i`)
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    expect(await sent()).toEqual([])
  })
})

describe("a client", () => {
  const denied = (sql: string, user: string | null = BOB) => expect(as(user, sql)).rejects.toThrow(/permission denied/)

  it("can't read tokens or the log, or send anything itself", async () => {
    await denied("select * from app_push_tokens")
    await denied("select * from app_push_log")
    await denied(`insert into app_push_tokens (token, user_id, platform, expo_project) values ('x', '${BOB}', 'android', 'p')`)
    await denied(`select app_push_send('x', null, array['${ALICE}']::uuid[], 'x', 'spam', null, null, null)`)
    await denied("select app_push_tidy()")
  })

  it("registers only a push token, and only signed in", async () => {
    await expect(register(null, "x")).rejects.toThrow(/permission denied/)
    await expect(as(BOB, "select app_push_register('http://x', 'android', 'p')")).rejects.toThrow(/Not a push token/)
  })
})

it("a failing send never fails the save", async () => {
  const photo = await add(ALICE, "photos", { caption: "sea" })
  await db.exec("alter table net.sent rename to broken")
  await add(BOB, "likes", { photo })
  await db.exec("alter table net.broken rename to sent")
  expect((await db.query("select 1 from likes")).rows).toHaveLength(1)
})

it("someone who gave no name is Someone", async () => {
  const photo = await add(ALICE, "photos", { caption: "sea" })
  await add(CARA, "likes", { photo })
  expect((await texts())[0][1]).toBe("Someone liked your photo")
})

describe("the generated SQL", () => {
  it("can be run again, and stops sending when the rules are gone", async () => {
    await db.exec(schemaSql(APP))
    const quiet = model(APP.collections.map(({ notify: _, ...c }) => c))
    expect(schemaSql(quiet)).not.toContain("app_push_tokens")
    await db.exec(schemaSql(quiet))
    await add(BOB, "likes", { photo: await add(ALICE, "photos", { caption: "sea" }) })
    expect(await sent()).toEqual([])
    await db.exec(schemaSql(APP))
  }, 60_000)

  it("keeps hostile text as text, and works for tables with a prefix", async () => {
    const title = `it's $$; drop table photos; -- \\' {actor}`
    const hostile = model(APP.collections.map((c) => (c.name === "likes" ? { ...c, notify: [{ ...c.notify![0], title }] } : c)))
    await db.exec(schemaSql(hostile, "old_"))
    await add(BOB, "old_likes", { photo: await add(ALICE, "old_photos", { caption: "sea" }) })
    expect((await texts())[0][1]).toBe(title.replace("{actor}", "Bob"))
  }, 60_000)

  it("drops a rule an unchecked data model got wrong", () => {
    const wrong = model(APP.collections.map((c) => (c.name === "likes" ? { ...c, notify: [{ on: "create", to: ['photo".x.ownerId'], title: "x" }] } : { ...c, notify: undefined })))
    expect(schemaSql(wrong)).not.toContain("create trigger app_push")
  })
})
