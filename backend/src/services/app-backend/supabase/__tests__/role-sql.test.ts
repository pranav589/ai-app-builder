import { PGlite } from "@electric-sql/pglite"
import { normalizeDataModel } from "@app/shared/app-runtime/data-model"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { BackendRow } from "../../app-backend"
import { giveRole, rolePeople, takeRole } from "../role-people"
import { schemaSql } from "../schema-sql"
import { ALICE, BOB, SUPABASE } from "./supabase-database"

// Roles decide who may do what, so they are tried on a real Postgres as the roles Supabase runs client requests under.

const CARA = "33333333-3333-4333-8333-333333333333"
const PG_NET = `
create schema net;
create table net.sent (id bigint generated always as identity primary key, url text, body jsonb);
create table net._http_response (id bigint, status_code int, content text, error_msg text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.sent (url, body) values (url, body) returning id $$;
insert into auth.users values ('${CARA}', '{"name": "Cara"}', 'Cara@example.com');`

const ROLES = { manager: { label: "Manager", join: "given" }, cook: { label: "Cook", join: "given", grantedBy: ["manager"] }, driver: { label: "Driver", join: "self" } }
const COLLECTIONS = [
  { name: "dishes", label: "Dishes", fields: [{ name: "title", type: "string" }], access: { read: "public", create: { role: "cook" }, update: { role: "cook" }, delete: { role: ["cook", "manager"] } } },
  {
    name: "orders",
    label: "Orders",
    fields: [{ name: "dish", type: "string" }, { name: "status", type: "string" }],
    access: { read: { role: ["cook"], owner: true }, create: "signedIn", update: { role: "cook" }, delete: "none" },
    notify: [{ on: "create", to: ["role:cook"], title: "New order: {dish}" }],
  },
]
const model = (roles: unknown = ROLES) => normalizeDataModel({ collections: COLLECTIONS, roles }, "h")

let db: PGlite
// The creator's calls run on the same database, as the role that owns it.
vi.mock("../../app-backend", () => ({ readEnv: () => ({}) }))
vi.mock("../../postgres-data/pool", () => ({
  appSql: () => async (text: TemplateStringsArray, ...values: unknown[]) => (await db.query(text.reduce((sql, part, i) => `${sql}$${i}${part}`), values)).rows,
}))

async function as<T = Record<string, unknown>>(user: string | null, sql: string): Promise<T[]> {
  await db.exec(`select set_config('request.jwt.claims', '${user ? JSON.stringify({ sub: user }) : ""}', false); set role ${user ? "authenticated" : "anon"};`)
  try {
    return (await db.query<T>(sql)).rows
  } finally {
    await db.exec("reset role;")
  }
}
const give = (user: string, role: string) => db.exec(`insert into app_roles (user_id, role) values ('${user}', '${role}') on conflict do nothing`)
const held = async () => (await db.query<{ role: string }>("select role from app_roles order by role")).rows.map((r) => r.role)
const denied = (p: Promise<unknown>) => expect(p).rejects.toThrow(/permission denied|row-level security/)

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE + PG_NET)
  await db.exec(schemaSql(model()))
}, 120_000)

beforeEach(async () => {
  await db.exec(schemaSql(model()))
  await db.exec("truncate app_roles, app_push_tokens, app_push_log, net.sent; delete from dishes; delete from orders;")
})

describe("what a role may do", () => {
  it("lets in only people with the role", async () => {
    await give(BOB, "cook")
    await denied(as(ALICE, "insert into dishes (title) values ('Dal')"))
    await denied(as(null, "insert into dishes (title) values ('Dal')"))
    await as(BOB, "insert into dishes (title) values ('Dal')")
    expect(await as(null, "select title from dishes")).toEqual([{ title: "Dal" }])
    expect(await as(ALICE, "update dishes set title = 'x' returning id")).toEqual([])
    await give(CARA, "manager")
    expect(await as(CARA, "update dishes set title = 'x' returning id")).toEqual([])
    expect(await as(CARA, "delete from dishes returning title")).toEqual([{ title: "Dal" }])
  })

  it("lets a record's creator follow it without changing it", async () => {
    await give(BOB, "cook")
    await as(ALICE, "insert into orders (dish, status) values ('Dal', 'placed')")
    expect(await as(CARA, "select id from orders")).toEqual([])
    expect(await as(ALICE, "select status from orders")).toEqual([{ status: "placed" }])
    expect(await as(ALICE, "update orders set status = 'ready' returning id")).toEqual([])
    expect(await as(BOB, "update orders set status = 'ready' returning status")).toEqual([{ status: "ready" }])
  })
})

describe("getting a role", () => {
  it("can't be written, whoever asks, and shows only one's own", async () => {
    await give(BOB, "cook")
    await denied(as(ALICE, `insert into app_roles (user_id, role) values ('${ALICE}', 'cook')`))
    await denied(as(BOB, `update app_roles set role = 'manager'`))
    await denied(as(BOB, `delete from app_roles`))
    await denied(as(BOB, "select role from app_roles"))
    expect(await as(ALICE, "select app_role_mine() as mine")).toEqual([{ mine: [] }])
    expect(await as(BOB, "select app_role_mine() as mine")).toEqual([{ mine: ["cook"] }])
  })

  it("is up to the person only where the app says so", async () => {
    await as(ALICE, "select app_role_join('driver')")
    await as(ALICE, "select app_role_join('driver')")
    for (const role of ["'cook'", "'manager'", "'boss'", "null"]) await expect(as(ALICE, `select app_role_join(${role})`)).rejects.toThrow("You can't take this role yourself.")
    await denied(as(null, "select app_role_join('driver')"))
    expect(await held()).toEqual(["driver"])
    await as(ALICE, "select app_role_leave('driver')")
    expect(await held()).toEqual([])
  })

  it("is given and taken by people whose role allows it, to someone with an account", async () => {
    await give(ALICE, "manager")
    await as(ALICE, "select app_role_give('cook', ' cara@Example.com ')")
    expect(await as(ALICE, "select name, email from app_role_people('cook')")).toEqual([{ name: "Cara", email: "Cara@example.com" }])
    await expect(as(ALICE, "select app_role_give('cook', 'nobody@example.com')")).rejects.toThrow("Nobody has signed up")
    await expect(as(ALICE, "select app_role_give('manager', 'bob@example.com')")).rejects.toThrow("You can't give this role.")
    await expect(as(CARA, "select app_role_give('cook', 'bob@example.com')")).rejects.toThrow("You can't give this role.")
    await expect(as(CARA, `select app_role_take('cook', '${CARA}')`)).rejects.toThrow("You can't take this role away.")
    expect(await as(CARA, "select * from app_role_people('cook')")).toEqual([])
    await as(ALICE, `select app_role_take('cook', '${CARA}')`)
    expect(await held()).toEqual(["manager"])
  })

  it("loses those who took it themselves once it has to be given", async () => {
    await as(ALICE, "select app_role_join('driver')")
    await give(BOB, "driver")
    await db.exec(schemaSql(model({ ...ROLES, driver: { label: "Driver", join: "given" } })))
    expect((await db.query("select user_id from app_roles")).rows).toEqual([{ user_id: BOB }])
  })
})

it("tells everyone with the role, except who did it", async () => {
  await give(BOB, "cook")
  await give(CARA, "cook")
  for (const [user, name] of [[ALICE, "alice"], [BOB, "bob"], [CARA, "cara"]]) await as(user, `select app_push_register('ExponentPushToken[${name}]', 'android', 'tendril', 'p')`)
  await as(CARA, "insert into orders (dish, status) values ('Dal', 'placed')")
  const sent = (await db.query<{ body: { to: string; title: string }[] }>("select body from net.sent")).rows.flatMap((r) => r.body)
  expect(sent.map((m) => [m.to, m.title])).toEqual([["ExponentPushToken[bob]", "New order: Dal"]])
})

describe("an app without them", () => {
  it("gets no roles table", () => {
    expect(schemaSql(normalizeDataModel({ collections: [{ ...COLLECTIONS[0], access: "shared" }] }, "h"))).not.toContain("app_role")
  })

  it("still works when a rule names a role nobody declared: only its creator gives it", () => {
    const sql = schemaSql({ ...model(), roles: undefined })
    expect(sql).toContain("create table if not exists public.app_roles")
    expect(sql).toContain("role_name <> all(array[]::text[])")
  })
})

describe("the creator's side", () => {
  const row = {} as BackendRow
  const people = async () => (await rolePeople("p", row)).map((p) => `${p.role}:${p.name}:${p.self}`)

  it("gives any role by email, lists who has it, and takes it away", async () => {
    await giveRole("p", row, "manager", "cara@EXAMPLE.com")
    expect(await rolePeople("p", row)).toEqual([{ role: "manager", id: CARA, name: "Cara", email: "Cara@example.com", self: false }])
    await takeRole("p", row, "manager", CARA)
    expect(await people()).toEqual([])
    await takeRole("p", row, "manager", "not-an-id")
  })

  it("keeps a role someone took once the creator has given it too", async () => {
    await as(CARA, "select app_role_join('driver')")
    expect(await people()).toEqual(["driver:Cara:true"])
    await giveRole("p", row, "driver", "cara@example.com")
    expect(await people()).toEqual(["driver:Cara:false"])
  })

  it("says so when nobody has that email, or the roles aren't in the database yet", async () => {
    await expect(giveRole("p", row, "cook", "nobody@example.com")).rejects.toMatchObject({ status: 404 })
    await db.exec("alter table app_roles rename to app_roles_away")
    try {
      await expect(rolePeople("p", row)).rejects.toMatchObject({ status: 409 })
    } finally {
      await db.exec("alter table app_roles_away rename to app_roles")
    }
  })
})
