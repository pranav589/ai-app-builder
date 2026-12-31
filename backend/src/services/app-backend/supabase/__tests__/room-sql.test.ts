import { PGlite } from "@electric-sql/pglite"
import type { CollectionAccess, DataModel, RoomRule } from "@app/shared/app-runtime/data-model-types"
import { beforeEach, describe, expect, it } from "vitest"
import { roomSql } from "../room-sql"
import { schemaSql } from "../schema-sql"
import { ALICE, BOB, SUPABASE } from "./supabase-database"

const MEMBERS: CollectionAccess = { read: { member: "memberships.group" }, create: "signedIn", update: "owner", delete: "owner" }
const model = (room: RoomRule | undefined, access: CollectionAccess | "shared" | "open" = MEMBERS): DataModel => ({
  collections: [
    { name: "chatGroups", label: "Groups", fields: [{ name: "name", type: "string" }], seed: [], access, ...(room ? { room } : {}) },
    { name: "memberships", label: "Memberships", fields: [{ name: "group", type: "relation", to: "chatGroups" }], seed: [], access: "private" },
  ],
  settings: {},
  user: { name: "A", email: "a@example.com" },
  hash: "h",
})
// The parts of Realtime its access rules use.
const REALTIME = `
create schema realtime;
create table realtime.messages (topic text, extension text, payload jsonb);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '')::text $$;
grant usage on schema realtime to anon, authenticated;
grant select, insert on realtime.messages to anon, authenticated;
insert into realtime.messages values ('t', 'broadcast', '{}'), ('t', 'postgres_changes', '{}');`

describe("who gets into a record's room", () => {
  let db: PGlite
  beforeEach(async () => {
    db = await PGlite.create()
    await db.exec(SUPABASE)
  }, 60_000)

  /** What Realtime itself asks when someone joins: may they read this channel's messages, and add one? */
  async function may(who: string | null, topic: string) {
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${who ? "authenticated" : "anon"}; select set_config('realtime.topic', '${topic}', true), set_config('request.jwt.claims', '${who ? JSON.stringify({ sub: who }) : ""}', true)`)
      const join = (await tx.query("select * from realtime.messages")).rows.length
      const send = await tx.query("insert into realtime.messages values ('t', 'presence', '{}')").then(() => true, () => false)
      return { join: join > 0, send }
    })
  }
  const group = async () => (await db.query<{ id: string }>(`insert into public.chatgroups (id, name, owner_id) values ('a:b', 'Trip', '${ALICE}') returning id`)).rows[0].id

  it("lets in those who may read the record, and nobody else", async () => {
    await db.exec(REALTIME)
    await db.exec(schemaSql(model({ typing: true })))
    await db.exec(schemaSql(model({ typing: true })))
    const topic = `room:chatgroups:${await group()}`
    expect(await may(ALICE, topic)).toEqual({ join: true, send: true })
    expect(await may(BOB, topic)).toEqual({ join: false, send: false })
    expect(await may(null, topic)).toEqual({ join: false, send: false })
    await db.exec(`insert into public.memberships (id, "group", owner_id) values ('m1', 'a:b', '${BOB}')`)
    expect(await may(BOB, topic)).toEqual({ join: true, send: true })
    for (const other of ["room:chatgroups:nope", "room:memberships:m1", "chatgroups:a:b", "lobby"]) expect(await may(BOB, other), other).toEqual({ join: false, send: false })
  }, 60_000)

  it("lets someone signed out watch what everyone may read, and speak only where they may change it", async () => {
    await db.exec(REALTIME)
    const access: CollectionAccess = { read: "public", create: "signedIn", update: "owner", delete: "owner" }
    await db.exec(schemaSql(model({ presence: true }, access)))
    const topic = `room:chatgroups:${await group()}`
    expect(await may(null, topic)).toEqual({ join: true, send: false })
    await db.exec(schemaSql(model({ presence: true }, "open")))
    expect(await may(null, topic)).toEqual({ join: true, send: true })
  }, 60_000)

  it("never stops the schema where there is no Realtime, and adds nothing to an app without rooms", async () => {
    await db.exec(schemaSql(model({ typing: true })))
    expect(roomSql(model(undefined), "")).toEqual([])
  }, 60_000)
})
