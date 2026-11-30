import { randomUUID } from "node:crypto"
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import postgres from "postgres"

import type { DataCollection, DataField, DataModel, DerivedField, FieldType, OnDelete } from "@app/shared/app-runtime/data-model-types"
import { encodeCursor, type NormalizedQuery } from "@app/shared/app-runtime/query"
import { AppBackendError, type AppAuthApi, type AppDataApi, type AppEnv, type AppRecord, type AppServices, type AppUser, type Scope } from "../contract"
import { compileQuery, derivedColumns, type Columns } from "./query-sql"

// The data plane of a generated app on CloudHike. CloudHike has no client
// data API (its database is reached with a connection string), so the app
// talks to this server, which holds the project's credentials and talks to
// its Database, Storage and Auth. Credentials never reach the browser or the AI.
//
// Layout in the app's database:
//   app_c_<collection>  one table per collection: id, created_at, updated_at, one real
//                        column per field the data model declares (text/numeric/boolean/
//                        timestamptz), plus an `extra` jsonb catch-all for anything a
//                        screen writes that isn't declared (keeps ad-hoc collections and
//                        fields working without a migration).
//   app_settings        key -> jsonb value (useSetting)
//   app_meta            'version': bumped on every write, polled for live sync

// ---------------------------------------------------------------- database

type Pool = { sql: postgres.Sql; url: string; lastUsed: number }
const g = globalThis as unknown as { __appPools?: Map<string, Pool>; __appPoolSweep?: ReturnType<typeof setInterval> }
const pools = (g.__appPools ??= new Map())
// Free CloudHike databases sleep after idle hours; don't hold connections open for nothing.
g.__appPoolSweep ??= setInterval(() => {
  for (const [id, p] of pools) if (Date.now() - p.lastUsed > 5 * 60_000) void p.sql.end({ timeout: 5 }).finally(() => pools.delete(id))
}, 60_000)
// Housekeeping only: never keeps the process alive.
g.__appPoolSweep.unref?.()

function dbUrl(env: AppEnv) {
  const url = env.DATABASE_URL || env.DIRECT_URL
  if (!url) throw new AppBackendError("The app's CloudHike database isn't ready.", 409)
  return url
}

export function appSql(projectId: string, env: AppEnv): postgres.Sql {
  const url = dbUrl(env)
  const hit = pools.get(projectId)
  if (hit && hit.url === url) {
    hit.lastUsed = Date.now()
    return hit.sql
  }
  if (hit) void hit.sql.end({ timeout: 5 })
  // DATABASE_URL goes through PgBouncer (transaction mode): no prepared statements.
  const sql = postgres(url, { max: 3, prepare: false, idle_timeout: 60, connect_timeout: 20 })
  pools.set(projectId, { sql, url, lastUsed: Date.now() })
  return sql
}

/** A schema change needs a session connection: DIRECT_URL when CloudHike gives one. */
async function withDirect<T>(env: AppEnv, fn: (sql: postgres.Sql) => Promise<T>) {
  const sql = postgres(env.DIRECT_URL || dbUrl(env), { max: 1, prepare: false, connect_timeout: 30 })
  try {
    return await fn(sql)
  } finally {
    await sql.end({ timeout: 5 })
  }
}

const COLLECTION = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/

export function tableName(collection: string) {
  if (!COLLECTION.test(collection)) throw new AppBackendError("Unknown collection.")
  return `app_c_${collection.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
}

const META_DDL = `
create table if not exists app_settings (key text primary key, value jsonb, updated_at timestamptz not null default now());
create table if not exists app_meta (key text primary key, value bigint not null default 0);
insert into app_meta (key, value) values ('version', 0) on conflict (key) do nothing;`

/** Field type -> the real Postgres column type it's given. */
const PG_TYPE: Record<FieldType, string> = {
  string: "text",
  text: "text",
  number: "numeric",
  boolean: "boolean",
  date: "timestamptz",
  image: "text",
  enum: "text",
  relation: "text",
}

// These names are the record's own fixed columns (or the catch-all); a data
// model field with one of these names would collide with them, so it's left
// out of the typed columns and falls back to living in `extra` instead.
const RESERVED_FIELD_NAMES = new Set(["id", "createdAt", "updatedAt", "ownerId", "extra"])
const COLUMN = /^[A-Za-z][A-Za-z0-9_]{0,47}$/

type EffectiveField = { name: string; column: string; type: FieldType; to?: string; onDelete?: OnDelete }

/**
 * The data model's fields for one collection, as real (quoted, validated)
 * column names. A field whose name can't be made a safe identifier, or that
 * collides with a reserved column or another field once sanitized, is
 * dropped here (its value still round-trips, just through `extra`) rather
 * than failing the whole sync over one bad field.
 */
function effectiveFields(fields: DataField[]): EffectiveField[] {
  const out: EffectiveField[] = []
  const seen = new Set<string>()
  for (const f of fields) {
    if (RESERVED_FIELD_NAMES.has(f.name)) continue
    const column = f.name.replace(/-/g, "_")
    if (!COLUMN.test(column) || seen.has(column)) continue
    seen.add(column)
    out.push({ name: f.name, column, type: f.type, ...(f.to ? { to: f.to } : {}), ...(f.onDelete ? { onDelete: f.onDelete } : {}) })
  }
  return out
}

const baseDdl = (table: string) => `
create table if not exists ${table} (
  id text primary key,
  created_at timestamptz not null default now(),
  updated_at timestamptz,
  owner_id text,
  extra jsonb not null default '{}'::jsonb
);
create index if not exists ${table}_created_idx on ${table} (created_at desc);`

/** Tables created before access rules existed have no owner column: add it (and its index) in place. */
const ownerDdl = (table: string) => `
alter table ${table} add column if not exists owner_id text;
create index if not exists ${table}_owner_idx on ${table} (owner_id);`

const columnDdl = (table: string, f: EffectiveField) => `alter table ${table} add column if not exists "${f.column}" ${PG_TYPE[f.type]};`

const ON_DELETE_SQL = { cascade: "cascade", setNull: "set null", restrict: "restrict" } as const

/** A relation column's foreign key. NOT VALID, so rows from before it existed (a text field turned into a relation) can't block it; every new write is checked. */
const foreignKeyDdl = (table: string, f: EffectiveField, parentTable: string) => {
  const name = `fk_${table}_${f.column}`.slice(0, 63)
  return `
do $$
begin
  if not exists (select 1 from pg_constraint where conname = '${name}') then
    alter table ${table} add constraint "${name}" foreign key ("${f.column}") references ${parentTable}(id) on delete ${ON_DELETE_SQL[f.onDelete ?? "setNull"]} not valid;
  end if;
end $$;`
}

/** A unique index over a set of fields (or "ownerId"); null when a field in it isn't a column. The name carries the columns, so a changed set gets its own index rather than reusing an old one. */
const uniqueDdl = (table: string, set: string[], fields: EffectiveField[]) => {
  const cols = set.map((n) => (n === "ownerId" ? "owner_id" : fields.find((f) => f.name === n)?.column))
  if (cols.some((c) => !c)) return null
  const name = `${table}_uq_${cols.join("_")}`.slice(0, 63)
  return `create unique index if not exists "${name}" on ${table} (${cols.map((c) => `"${c}"`).join(", ")});`
}

/**
 * A table from before fields had their own columns (everything lived in one
 * `data` jsonb blob): renames that column to `extra` (the same role, new
 * name) and backfills each declared field's new column from it. Idempotent
 * either way — a table that never had a `data` column, or was already
 * migrated, just runs the (then-empty) backfill updates as a no-op.
 */
const migrateLegacyDdl = (table: string, fields: EffectiveField[]) => {
  const rename = `
do $$
begin
  if exists (select 1 from information_schema.columns where table_name = '${table}' and column_name = 'data')
     and not exists (select 1 from information_schema.columns where table_name = '${table}' and column_name = 'extra') then
    alter table ${table} rename column data to extra;
  end if;
end $$;`
  const casts: Record<FieldType, string> = { string: "", text: "", number: "::numeric", boolean: "::boolean", date: "::timestamptz", image: "", enum: "", relation: "" }
  const backfills = fields.map((f) => {
    const raw = `extra->>'${f.name}'`
    // A field left blank (e.g. no expiry date set) stored "" in the old blob; casting "" straight
    // to numeric/boolean/timestamptz errors, so an empty string becomes null instead, same as unset.
    const value = casts[f.type] ? `nullif(${raw}, '')${casts[f.type]}` : raw
    return `update ${table} set "${f.column}" = ${value} where "${f.column}" is null and extra ? '${f.name}';`
  })
  return [rename, ...backfills].join("\n")
}

/** Ensures a collection's table has every current field as a real column (new table or an older one). */
async function ensureTable(sql: postgres.Sql, table: string, fields: EffectiveField[]) {
  await sql.unsafe(baseDdl(table))
  await sql.unsafe(ownerDdl(table))
  for (const f of fields) await sql.unsafe(columnDdl(table, f))
  await sql.unsafe(migrateLegacyDdl(table, fields))
}

/** A collection's table with its relations and unique sets, after the tables its relations point at (a foreign key needs its target to exist). */
async function ensureCollection(sql: postgres.Sql, model: DataModel | null | undefined, collection: string, done = new Set<string>()) {
  if (done.has(collection)) return
  done.add(collection)
  const c = model?.collections.find((x) => x.name === collection)
  const table = tableName(collection)
  const fields = effectiveFields(c?.fields ?? [])
  const relations = fields.filter((f) => f.type === "relation" && f.to)
  for (const f of relations) await ensureCollection(sql, model, f.to!, done)
  await ensureTable(sql, table, fields)
  for (const f of relations) await sql.unsafe(foreignKeyDdl(table, f, tableName(f.to!)))
  for (const set of c?.unique ?? []) {
    const ddl = uniqueDdl(table, set, fields)
    // Rows from before the constraint may already break it; that must not stop the rest of the schema.
    if (ddl) await sql.unsafe(ddl).catch((e) => console.warn(`unique index on ${table} (${set.join(", ")}) not created:`, e instanceof Error ? e.message : e))
  }
}

/** Collections with the ones others point at first, so seed rows exist before the rows that reference them. */
function parentsFirst(collections: DataCollection[]): DataCollection[] {
  const byName = new Map(collections.map((c) => [c.name, c]))
  const out: DataCollection[] = []
  const seen = new Set<string>()
  const visit = (c: DataCollection) => {
    if (seen.has(c.name)) return
    seen.add(c.name)
    for (const f of c.fields) if (f.type === "relation" && f.to && byName.has(f.to)) visit(byName.get(f.to)!)
    out.push(c)
  }
  collections.forEach(visit)
  return out
}

/**
 * Creates the tables for the app's data model (one real column per declared
 * field, migrating an older single-jsonb-column table in place) and seeds
 * collections that are still empty. Idempotent, and never deletes data: a
 * revised plan adds tables and columns, it doesn't drop the old ones.
 */
export async function syncSchema(env: AppEnv, model: DataModel) {
  await withDirect(env, async (sql) => {
    await sql.unsafe(META_DDL)
    for (const c of parentsFirst(model.collections)) {
      const table = tableName(c.name)
      const fields = effectiveFields(c.fields)
      await ensureCollection(sql, model, c.name)
      const [{ n }] = await sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table}`)
      if (n === 0 && c.seed.length) {
        const stamp = Date.now()
        for (const [i, r] of c.seed.entries()) {
          const { id, createdAt, updatedAt: _u, ...rest } = r as Record<string, unknown>
          const created = typeof createdAt === "string" ? createdAt : new Date(stamp - i * 3_600_000).toISOString()
          const { columns, values, extra } = splitRecord(fields, rest)
          const cols = ["id", "created_at", ...columns.map((col) => `"${col}"`), "extra"]
          const placeholders = cols.map((_, idx) => (idx === cols.length - 1 ? `$${idx + 1}::jsonb` : `$${idx + 1}`))
          await sql.unsafe(`insert into ${table} (${cols.join(", ")}) values (${placeholders.join(", ")}) on conflict (id) do nothing`, [
            String(id ?? randomUUID()),
            created,
            ...values,
            sql.json(extra as postgres.JSONValue),
          ] as postgres.ParameterOrJSON<never>[])
        }
      }
    }
    for (const [key, value] of Object.entries(model.settings)) {
      await sql`insert into app_settings (key, value) values (${key}, ${sql.json(value as postgres.JSONValue)}) on conflict (key) do nothing`
    }
  })
}

/** A field's JS value as its column expects it. `undefined` (absent) becomes a plain null. Exported for its own test coverage, not used outside this file. */
export function toColumnValue(type: FieldType, v: unknown): unknown {
  if (v === undefined || v === null) return null
  if (type === "number") return typeof v === "number" ? v : Number(v)
  if (type === "boolean") return typeof v === "boolean" ? v : Boolean(v)
  // A relation holds a record id; blank means "none", which a foreign key only accepts as null.
  if (type === "relation" && v === "") return null
  // postgres.js's own date serializer does `new Date(v).toISOString()` with
  // no validation of its own: an empty or malformed date string (bad seed
  // data, or a field the data model calls "date" that doesn't actually hold
  // one) throws RangeError mid-insert and aborts the whole provisioning
  // transaction. Checking it here turns that into a dropped value instead.
  if (type === "date" && (typeof v !== "string" || Number.isNaN(new Date(v).getTime()))) return null
  return v
}

/** Splits a full record's values into its declared columns (in the model's order) plus anything left over, for an insert. */
function splitRecord(fields: EffectiveField[], values: Record<string, unknown>) {
  const columns: string[] = []
  const vals: unknown[] = []
  const used = new Set<string>()
  for (const f of fields) {
    used.add(f.name)
    columns.push(f.column)
    vals.push(toColumnValue(f.type, values[f.name]))
  }
  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) if (!used.has(k)) extra[k] = v
  return { columns, values: vals, extra }
}

/** Same split, but for a partial patch: only the keys actually present move to their column (so an unset field is left alone, not nulled out). */
function splitPatch(fields: EffectiveField[], patch: Record<string, unknown>) {
  const sets: { column: string; value: unknown }[] = []
  const used = new Set<string>()
  for (const f of fields) {
    if (!(f.name in patch)) continue
    used.add(f.name)
    sets.push({ column: f.column, value: toColumnValue(f.type, patch[f.name]) })
  }
  const extraPatch: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) if (!used.has(k)) extraPatch[k] = v
  return { sets, extraPatch }
}

/** A row (every real column, plus `extra`) back into the record shape a screen expects. */
function toRecord(row: Record<string, unknown>, fields: EffectiveField[], derived?: Record<string, DerivedField>): AppRecord {
  const out: AppRecord = { ...((row.extra as Record<string, unknown> | null) ?? {}) }
  for (const f of fields) {
    const v = row[f.column]
    out[f.name] = v === null || v === undefined ? null : f.type === "number" ? Number(v) : f.type === "date" ? new Date(v as string).toISOString() : v
  }
  for (const [name, d] of Object.entries(derived ?? {})) {
    const v = row[`_d_${name}`]
    if (v !== undefined) out[name] = "count" in d ? Number(v) : Boolean(v)
  }
  out.id = row.id as string
  out.ownerId = (row.owner_id as string | null | undefined) ?? null
  out.createdAt = new Date(row.created_at as string).toISOString()
  if (row.updated_at) out.updatedAt = new Date(row.updated_at as string).toISOString()
  return out
}

/**
 * The size limit applies to everything a write carries (id/timestamps
 * stripped, those are separate columns), whichever columns or `extra` it
 * ends up in.
 */
const clean = (values: Record<string, unknown>) => {
  // ownerId is the server's to set (from the signed-in user), never the app's.
  const { id: _i, createdAt: _c, updatedAt: _u, ownerId: _o, ...rest } = values ?? {}
  if (JSON.stringify(rest).length > 256_000) throw new AppBackendError("That item is too large to save.")
  return rest
}

const missingTable = (e: unknown) => (e as { code?: string })?.code === "42P01"
const missingColumn = (e: unknown) => (e as { code?: string })?.code === "42703"

async function bump(sql: postgres.Sql) {
  await sql`update app_meta set value = value + 1 where key = 'version'`
}

const newId = () => `r${Date.now().toString(36)}${randomUUID().slice(0, 8)}`

type Row = Record<string, unknown>

/** A broken unique or foreign-key constraint, as the answer the app should get instead of a 500. */
async function guarded<T>(run: () => Promise<T>, deleting = false): Promise<T> {
  try {
    return await run()
  } catch (e) {
    const code = (e as { code?: string })?.code
    if (code === "23505") throw new AppBackendError("That already exists.", 409)
    // 23503 is a foreign key broken on write; "on delete restrict" reports as 23001 instead.
    if (code === "23503" || code === "23001") throw deleting ? new AppBackendError("That can't be deleted because other items still use it.", 409) : new AppBackendError("That refers to an item that doesn't exist.", 400)
    throw e
  }
}

/** `model` is the project's current data model, so each collection's writes land in its declared columns. A collection it doesn't name (or no model at all) just keeps everything in `extra`. */
export function dataApi(projectId: string, env: AppEnv, model?: DataModel | null): AppDataApi {
  const sql = appSql(projectId, env)
  const collectionOf = (name: string) => model?.collections.find((c) => c.name === name)
  const fieldsOf = (collection: string) => effectiveFields(collectionOf(collection)?.fields ?? [])
  const columnOf = (collection: string, field: string) => fieldsOf(collection).find((f) => f.name === field)?.column

  // A table made before owner tracking (or before a field or relation existed) lacks a column: bring it up to date once, then retry the call.
  const withCurrentSchema = async <T>(collection: string, run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (e) {
      if (!missingColumn(e)) throw e
      await ensureCollection(sql, model, collection)
      return run()
    }
  }

  /** What a read selects: every column of the row, plus the collection's derived values. `params` gets the viewer's id when a derived field needs it. */
  const readSelect = (collection: string, params: unknown[], viewerId?: string) => {
    const c = collectionOf(collection)
    let viewer: string | null = null
    if (viewerId && c?.derived && Object.values(c.derived).some((d) => "exists" in d)) {
      params.push(viewerId)
      viewer = `$${params.length}`
    }
    const derived = c ? derivedColumns(c, tableName, columnOf, viewer) : []
    return `t.*${derived.length ? `, ${derived.join(", ")}` : ""}`
  }

  const run = (query: string, params: unknown[]) => sql.unsafe<Row[]>(query, params as postgres.ParameterOrJSON<never>[])

  return {
    async list(collection: string, scope?: Scope) {
      const table = tableName(collection)
      const fields = fieldsOf(collection)
      const derived = collectionOf(collection)?.derived
      try {
        const rows = await withCurrentSchema(collection, () => {
          const params: unknown[] = []
          const select = readSelect(collection, params, scope?.viewerId)
          let where = ""
          if (scope?.ownerId) {
            params.push(scope.ownerId)
            where = `where t.owner_id = $${params.length}`
          }
          return run(`select ${select} from ${table} t ${where} order by t.created_at desc limit 1000`, params)
        })
        return rows.map((r) => toRecord(r, fields, derived))
      } catch (e) {
        if (missingTable(e)) return []
        throw e
      }
    },
    async get(collection: string, id: string, scope?: Scope) {
      const table = tableName(collection)
      const fields = fieldsOf(collection)
      const derived = collectionOf(collection)?.derived
      try {
        const [row] = await withCurrentSchema(collection, () => {
          const params: unknown[] = []
          const select = readSelect(collection, params, scope?.viewerId)
          params.push(id)
          return run(`select ${select} from ${table} t where t.id = $${params.length}`, params)
        })
        return row ? toRecord(row, fields, derived) : null
      } catch (e) {
        if (missingTable(e)) return null
        throw e
      }
    },
    async query(collection: string, q: NormalizedQuery, scope?: Scope) {
      const table = tableName(collection)
      const fields = fieldsOf(collection)
      const derived = collectionOf(collection)?.derived
      const columns: Columns = {
        id: { expr: "t.id", date: false },
        ownerId: { expr: "t.owner_id", date: false },
        createdAt: { expr: "t.created_at", date: true },
        updatedAt: { expr: "t.updated_at", date: true },
        ...Object.fromEntries(fields.map((f) => [f.name, { expr: `t."${f.column}"`, date: f.type === "date" }])),
      }
      try {
        const rows = await withCurrentSchema(collection, () => {
          const params: unknown[] = []
          const select = readSelect(collection, params, scope?.viewerId)
          const { where, orderBy, limit } = compileQuery(q, columns, params, scope?.ownerId)
          // One row more than asked for says whether there is a next page.
          return run(`select ${select} from ${table} t ${where} ${orderBy} limit ${limit + 1}`, params)
        })
        const items = rows.slice(0, q.limit).map((r) => toRecord(r, fields, derived))
        return { items, ...(rows.length > q.limit ? { nextCursor: encodeCursor(q.sort, items[items.length - 1]) } : {}) }
      } catch (e) {
        if (missingTable(e)) return { items: [] }
        throw e
      }
    },
    async insert(collection: string, values: Record<string, unknown>, ownerId?: string) {
      const table = tableName(collection)
      const fields = fieldsOf(collection)
      const { columns, values: vals, extra } = splitRecord(fields, clean(values))
      const cols = ["id", ...columns.map((c) => `"${c}"`), ...(ownerId ? ["owner_id"] : []), "extra"]
      const placeholders = cols.map((_, i) => (i === cols.length - 1 ? `$${i + 1}::jsonb` : `$${i + 1}`))
      const insert = () =>
        run(`insert into ${table} (${cols.join(", ")}) values (${placeholders.join(", ")}) returning *`, [newId(), ...vals, ...(ownerId ? [ownerId] : []), sql.json(extra as postgres.JSONValue)])
      let rows: Row[]
      try {
        rows = await guarded(insert)
      } catch (e) {
        if (!missingTable(e) && !missingColumn(e)) throw e
        await ensureCollection(sql, model, collection)
        rows = await guarded(insert)
      }
      await bump(sql)
      return toRecord(rows[0], fields)
    },
    async update(collection: string, id: string, patch: Record<string, unknown>, scope?: Scope) {
      const table = tableName(collection)
      const fields = fieldsOf(collection)
      const { sets, extraPatch } = splitPatch(fields, clean(patch))
      const assigns = sets.map((s, i) => `"${s.column}" = $${i + 2}`)
      const params: unknown[] = [id, ...sets.map((s) => s.value)]
      if (Object.keys(extraPatch).length) {
        assigns.push(`extra = extra || $${params.length + 1}::jsonb`)
        params.push(sql.json(extraPatch as postgres.JSONValue))
      }
      assigns.push("updated_at = now()")
      // One statement, so "is it theirs" and "change it" can't be separated by someone else's write.
      let where = "id = $1"
      if (scope?.ownerId) {
        params.push(scope.ownerId)
        where += ` and owner_id = $${params.length}`
      }
      const rows = await guarded(() => withCurrentSchema(collection, () => run(`update ${table} set ${assigns.join(", ")} where ${where} returning *`, params))).catch((e) =>
        missingTable(e) ? [] : Promise.reject(e)
      )
      if (!rows.length) throw new AppBackendError("That item no longer exists.", 404)
      await bump(sql)
      return toRecord(rows[0], fields)
    },
    async remove(collection: string, id: string, scope?: Scope) {
      const table = tableName(collection)
      const rows = await guarded(
        () =>
          withCurrentSchema(collection, () =>
            scope?.ownerId
              ? run(`delete from ${table} where id = $1 and owner_id = $2 returning id`, [id, scope.ownerId])
              : run(`delete from ${table} where id = $1 returning id`, [id])
          ),
        true
      ).catch((e) => (missingTable(e) ? [] : Promise.reject(e)))
      if (scope?.ownerId && !rows.length) throw new AppBackendError("That item no longer exists.", 404)
      await bump(sql)
    },
    async settings() {
      const rows = await sql<{ key: string; value: unknown }[]>`select key, value from app_settings`.catch((e) =>
        missingTable(e) ? [] : Promise.reject(e)
      )
      return Object.fromEntries(rows.map((r) => [r.key, r.value]))
    },
    async setSetting(key: string, value: unknown) {
      if (!/^[\w.:-]{1,80}$/.test(key)) throw new AppBackendError("Invalid setting name.")
      await sql`insert into app_settings (key, value, updated_at) values (${key}, ${sql.json((value ?? null) as postgres.JSONValue)}, now())
        on conflict (key) do update set value = excluded.value, updated_at = now()`
      await bump(sql)
    },
    async version() {
      const [row] = await sql<{ value: string }[]>`select value from app_meta where key = 'version'`.catch(() => [])
      return Number(row?.value ?? 0)
    },
  }
}

// ---------------------------------------------------------------- storage

function s3(env: AppEnv) {
  if (!env.S3_ENDPOINT || !env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY)
    throw new AppBackendError("The app's CloudHike storage isn't ready.", 409)
  return {
    bucket: env.S3_BUCKET,
    client: new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION || "auto",
      forcePathStyle: true,
      credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    }),
  }
}

const MAX_UPLOAD = 8 * 1024 * 1024
const TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/gif": "gif", "image/heic": "heic", "application/pdf": "pdf" }

/** Stores a picked file in the app's bucket. `fileUrl` maps the stored key to the URL this server serves it from. */
export async function uploadFile(env: AppEnv, dataUrl: string, fileUrl: (key: string) => string) {
  const m = /^data:([\w/+.-]+);base64,(.*)$/s.exec(dataUrl)
  if (!m) throw new AppBackendError("That file couldn't be read.")
  const type = m[1].toLowerCase()
  const ext = TYPES[type]
  if (!ext) throw new AppBackendError("That file type isn't supported.")
  const body = Buffer.from(m[2], "base64")
  if (body.length > MAX_UPLOAD) throw new AppBackendError("That file is too large (8 MB max).")
  const key = `uploads/${new Date().toISOString().slice(0, 7)}/${randomUUID()}.${ext}`
  const { client, bucket } = s3(env)
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: type, CacheControl: "public, max-age=31536000, immutable" }))
  return { url: fileUrl(key) }
}

const FILE_KEY = /^uploads\/\d{4}-\d{2}\/[0-9a-f-]{36}\.([a-z]{2,5})$/

/** The bytes of a stored file, for serving from our origin. */
export async function readFile(env: AppEnv, key: string) {
  const m = FILE_KEY.exec(key)
  if (!m) throw new AppBackendError("Not found.", 404)
  const { client, bucket } = s3(env)
  const obj = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key })).catch((e) => {
    if ((e as { name?: string })?.name === "NoSuchKey") throw new AppBackendError("Not found.", 404)
    throw e
  })
  const type = Object.entries(TYPES).find(([, ext]) => ext === m[1])?.[0] ?? "application/octet-stream"
  return { body: await obj.Body!.transformToByteArray(), type }
}

// ---------------------------------------------------------------- auth (the app's own end users)

async function authCall<T>(env: AppEnv, path: string, init: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  if (!env.AUTH_URL || !env.AUTH_PUBLISHABLE_KEY) throw new AppBackendError("The app's CloudHike Auth isn't ready.", 409)
  const headers: Record<string, string> = { "x-api-key": env.AUTH_PUBLISHABLE_KEY }
  if (init.body !== undefined) headers["content-type"] = "application/json"
  if (init.token) headers.authorization = `Bearer ${init.token}`
  let res: Response
  try {
    res = await fetch(`${env.AUTH_URL.replace(/\/+$/, "")}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      cache: "no-store",
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new AppBackendError("Couldn't reach the sign-in service. Try again.", 503)
  }
  const data = (await res.json().catch(() => null)) as (T & { message?: string }) | null
  if (!res.ok) {
    if (res.status === 503) throw new AppBackendError("The app's backend is waking up. Try again in a moment.", 503)
    throw new AppBackendError(res.status < 500 && data?.message ? data.message : "Something went wrong. Try again.", res.status < 500 ? res.status : 502)
  }
  return data as T
}

const toUser = (u: { id: string; name?: string | null; email: string; image?: string | null }): AppUser => ({
  id: u.id,
  name: u.name || u.email.split("@")[0],
  email: u.email,
  ...(u.image ? { avatar: u.image } : {}),
})

/** `resetRedirect` is where the emailed password-reset link lands. */
export function authApi(env: AppEnv, resetRedirect: string): AppAuthApi {
  type AuthRes = { token: string; user: { id: string; name?: string; email: string; image?: string } }
  return {
    async signUp(input: { name?: string; email: string; password: string }) {
      if (String(input.password ?? "").length < 8) throw new AppBackendError("Use at least 8 characters for the password.")
      const r = await authCall<AuthRes>(env, "/sign-up/email", {
        method: "POST",
        body: { name: input.name?.trim() || input.email.split("@")[0], email: input.email, password: input.password },
      })
      return { token: r.token, user: toUser(r.user) }
    },
    async signIn(input: { email: string; password: string }) {
      const r = await authCall<AuthRes>(env, "/sign-in/email", { method: "POST", body: { email: input.email, password: input.password } })
      return { token: r.token, user: toUser(r.user) }
    },
    async current(token: string) {
      if (!token) return null
      const r = await authCall<{ user?: AuthRes["user"] } | null>(env, "/get-session", { token }).catch((e) => {
        if (e instanceof AppBackendError && e.status === 401) return null
        throw e
      })
      return r?.user ? toUser(r.user) : null
    },
    async signOut(token: string) {
      if (token) await authCall(env, "/sign-out", { method: "POST", body: {}, token }).catch(() => {})
    },
    async resetPassword(email: string) {
      await authCall(env, "/request-password-reset", { method: "POST", body: { email, redirectTo: resetRedirect } })
    },
  }
}

/** Everything the op protocol needs, on this project's database, bucket and auth. Used by the builder and by the self-host server. */
export function appServices(input: {
  projectId: string
  env: AppEnv
  /** The project's current data model: writes for a collection it declares land in that collection's real columns. */
  model?: DataModel | null
  /** Maps a stored file's key to the URL it's served from. */
  fileUrl: (key: string) => string
  /** Where the emailed password-reset link lands. */
  resetRedirect: string
}): AppServices {
  return {
    data: dataApi(input.projectId, input.env, input.model),
    auth: authApi(input.env, input.resetRedirect),
    upload: (dataUrl) => uploadFile(input.env, dataUrl, input.fileUrl),
  }
}
