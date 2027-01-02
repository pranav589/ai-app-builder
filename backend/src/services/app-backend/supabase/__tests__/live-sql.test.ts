import { PGlite } from "@electric-sql/pglite"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { beforeEach, describe, expect, it } from "vitest"
import { schemaSql } from "../schema-sql"
import { SUPABASE } from "./supabase-database"

const model = (live: boolean): DataModel => ({
  collections: [
    { name: "groupMessages", label: "Messages", fields: [{ name: "text", type: "string" }], seed: [], access: "shared", ...(live ? { live: true as const } : {}) },
    { name: "posts", label: "Posts", fields: [{ name: "text", type: "string" }], seed: [] },
  ],
  settings: {},
  user: { name: "A", email: "a@example.com" },
  hash: "h",
})
const announced = async (db: PGlite) => (await db.query<{ tablename: string }>("select tablename from pg_publication_tables where pubname = 'supabase_realtime'")).rows.map((r) => r.tablename)

describe("live collections in the database", () => {
  let db: PGlite
  beforeEach(async () => {
    db = await PGlite.create()
    await db.exec(SUPABASE)
  }, 60_000)

  it("announces only live tables, and can run again", async () => {
    await db.exec("create publication supabase_realtime")
    await db.exec(schemaSql(model(true)))
    await db.exec(schemaSql(model(true)))
    expect(await announced(db)).toEqual(["groupmessages"])
  }, 60_000)

  it("never stops the schema where there is nothing to announce with", async () => {
    await db.exec(schemaSql(model(true)))
    expect(await announced(db)).toEqual([])
  }, 60_000)

  it("leaves the SQL of an app with nothing live as it was, so connected apps don't sync again", () => {
    expect(schemaSql(model(false))).not.toContain("supabase_realtime")
  })
})
