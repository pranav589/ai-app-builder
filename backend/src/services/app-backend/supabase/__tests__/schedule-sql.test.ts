import { PGlite } from "@electric-sql/pglite"
import type { DataCollection, DataModel, ScheduleRule } from "@app/shared/app-runtime/data-model-types"
import { beforeAll, beforeEach, describe, expect, it } from "vitest"
import { schemaSql } from "../schema-sql"
import { ALICE, BOB, SUPABASE } from "./supabase-database"

// Run on a real Postgres, with stand-ins for pg_net (keeps what would have been sent) and pg_cron (keeps the jobs; the
// tests call the tick themselves).

const STAND_INS = `
create schema net;
create table net.sent (id bigint generated always as identity primary key, url text, body jsonb);
create table net._http_response (id bigint, status_code int, content text, error_msg text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.sent (url, body) values (url, body) returning id $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
  insert into cron.job values (job_name, schedule, command) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create function cron.unschedule(job_name text) returns boolean language sql as $$ delete from cron.job where jobname = job_name returning true $$;`

const collection = (name: string, fields: DataCollection["fields"], schedule: ScheduleRule[]): DataCollection => ({ name, label: name, fields, seed: [], access: "private", schedule })
const model = (collections: DataCollection[]): DataModel => ({ collections, settings: {}, user: { name: "A", email: "a@example.com" }, hash: "h" })

const APP = model([
  collection("events", [{ name: "name", type: "string" }, { name: "startsAt", type: "datetime" }], [{ at: { field: "startsAt", minutes: -60 }, notify: { to: ["ownerId"], title: "{name} starts soon", opens: "event" } }]),
  collection("tasks", [{ name: "title", type: "string" }, { name: "dueAt", type: "date" }, { name: "done", type: "boolean" }, { name: "overdue", type: "boolean" }], [
    { at: { field: "dueAt" }, match: { done: false }, set: { overdue: true } },
  ]),
  collection("stories", [{ name: "caption", type: "string" }], [{ at: { field: "createdAt", minutes: 1440 }, delete: true }]),
])

let db: PGlite

async function as(user: string, sql: string) {
  await db.exec(`select set_config('request.jwt.claims', '${JSON.stringify({ sub: user })}', false); set role authenticated;`)
  try {
    return (await db.query<Record<string, string>>(sql)).rows
  } finally {
    await db.exec("reset role;")
  }
}
const add = async (user: string, table: string, values: Record<string, unknown>) =>
  (await as(user, `insert into ${table} (${Object.keys(values).map((k) => `"${k}"`).join(", ")}) values (${Object.values(values).map((v) => `'${v}'`).join(", ")}) returning id`))[0].id
const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString()
const tick = () => db.exec("select app_schedule_tick()")
const titles = async () => (await db.query<{ body: { to: string; title: string; data: Record<string, string> }[] }>("select body from net.sent order by id")).rows.flatMap((r) => r.body.map((m) => m.title))

beforeAll(async () => {
  db = await PGlite.create()
  await db.exec(SUPABASE + STAND_INS)
  await db.exec(schemaSql(APP))
  await as(ALICE, "select app_push_register('ExponentPushToken[alice]', 'android', 'tendril', 'proj-1')")
  await as(BOB, "select app_push_register('ExponentPushToken[bob]', 'android', 'tendril', 'proj-1')")
}, 120_000)

beforeEach(async () => {
  await db.exec("truncate app_push_log, app_schedule_sent, net.sent; delete from events; delete from tasks; delete from stories;")
})

it("runs every five minutes through pg_cron, which only the database can call", async () => {
  expect((await db.query("select jobname, schedule, command from cron.job")).rows).toEqual([{ jobname: "app-schedule", schedule: "*/5 * * * *", command: 'select public."app_schedule_tick"()' }])
  await expect(as(ALICE, "select app_schedule_tick()")).rejects.toThrow(/permission denied/)
  await expect(as(ALICE, "select * from app_schedule_sent")).rejects.toThrow(/permission denied/)
})

describe("a push before an event", () => {
  it("tells the owner once its moment comes, and only once", async () => {
    const soon = await add(ALICE, "events", { name: "Yoga", startsAt: inMinutes(30) })
    await add(BOB, "events", { name: "Run", startsAt: inMinutes(180) })
    await tick()
    await tick()
    expect(await titles()).toEqual(["Yoga starts soon"])
    expect((await db.query<{ body: { to: string; data: Record<string, string> }[] }>("select body from net.sent")).rows[0].body[0]).toMatchObject({ to: "ExponentPushToken[alice]", data: { opens: "event", id: soon } })
  })

  it("tells again when the event moves, but not about one long past", async () => {
    const id = await add(ALICE, "events", { name: "Yoga", startsAt: inMinutes(30) })
    await add(ALICE, "events", { name: "Old", startsAt: inMinutes(-3 * 24 * 60) })
    await tick()
    await as(ALICE, `update events set "startsAt" = '${inMinutes(40)}' where id = '${id}'`)
    await tick()
    expect(await titles()).toEqual(["Yoga starts soon", "Yoga starts soon"])
  })
})

describe("changing fields", () => {
  it("marks what is due and not done, once", async () => {
    const late = await add(ALICE, "tasks", { title: "Pay rent", dueAt: inMinutes(-10) })
    const done = await add(ALICE, "tasks", { title: "Call mum", dueAt: inMinutes(-10), done: true })
    const later = await add(ALICE, "tasks", { title: "Plan trip", dueAt: inMinutes(600) })
    await tick()
    const rows = (await db.query<{ id: string; overdue: boolean | null; updated_at: string }>("select id, overdue, updated_at from tasks")).rows
    expect(Object.fromEntries(rows.map((r) => [r.id, r.overdue]))).toEqual({ [late]: true, [done]: false, [later]: false })
    const stamp = rows.find((r) => r.id === late)!.updated_at
    await tick()
    expect((await db.query<{ updated_at: string }>(`select updated_at from tasks where id = '${late}'`)).rows[0].updated_at).toEqual(stamp)
  })
})

it("deletes stories a day after they were added", async () => {
  const old = await add(ALICE, "stories", { caption: "yesterday" })
  const fresh = await add(ALICE, "stories", { caption: "today" })
  await db.exec(`update stories set created_at = now() - interval '25 hours' where id = '${old}'`)
  await tick()
  expect((await db.query<{ id: string }>("select id from stories")).rows.map((r) => r.id)).toEqual([fresh])
})

it("keeps running the other rules when one fails", async () => {
  await db.exec("alter table tasks rename column overdue to late")
  try {
    const old = await add(ALICE, "stories", { caption: "yesterday" })
    await db.exec(`update stories set created_at = now() - interval '25 hours' where id = '${old}'`)
    await tick()
    expect((await db.query("select id from stories")).rows).toEqual([])
  } finally {
    await db.exec("alter table tasks rename column late to overdue")
  }
})

it("removes the job and the function once no rule is left", async () => {
  const fresh = await PGlite.create()
  await fresh.exec(SUPABASE + STAND_INS)
  await fresh.exec(schemaSql(APP))
  await fresh.exec(schemaSql(model(APP.collections.map(({ schedule: _s, ...c }) => c))))
  expect((await fresh.query("select * from cron.job")).rows).toEqual([])
  expect((await fresh.query("select to_regproc('public.app_schedule_tick') as tick")).rows).toEqual([{ tick: null }])
}, 120_000)
