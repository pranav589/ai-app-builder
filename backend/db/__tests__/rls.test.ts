import { readFileSync } from "node:fs"
import { getTableName, is } from "drizzle-orm"
import { PgTable } from "drizzle-orm/pg-core"
import { describe, expect, it } from "vitest"

import * as schema from "../schema"

const ddl = readFileSync(new URL("../sql/zz-row-level-security.sql", import.meta.url), "utf8")

describe("platform row level security", () => {
  it("is enabled for every table in the schema, or the publishable key can read it over Supabase's REST API", () => {
    const tables = Object.values(schema).flatMap((v) => (is(v, PgTable) ? [getTableName(v)] : []))
    expect(tables.length).toBeGreaterThan(0)
    expect(tables.filter((t) => !ddl.includes(`alter table if exists public.${t} enable row level security;`))).toEqual([])
  })
})
