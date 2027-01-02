import { randomUUID } from "node:crypto"
import type postgres from "postgres"

import type { DataCollection, DataField, DataModel, DerivedField, FieldType, OnDelete } from "@app/shared/app-runtime/data-model-types"
import { asList, asLocation, emptyValue, holdsDate } from "@app/shared/app-runtime/field-values"
import { encodeCursor, type NormalizedQuery } from "@app/shared/app-runtime/query"
import { AppBackendError, narrows, type AppDataApi, type AppEnv, type AppRecord, type Scope } from "../contract"
import { appSql, withDirect } from "./pool"
import { compileQuery, derivedColumns, type Columns } from "./query-sql"

// The data plane of a generated app on any provider that offers Postgres. The
// providers' own client APIs are not used: the app talks to this server, which
// holds the project's connection string and credentials never reach the
// browser or the AI.
//
// Layout in the app's database:
//   app_c_<collection>  one table per collection: id, created_at, updated_at, one real
//                        column per field the data model declares (text/numeric/boolean/
//                        timestamptz), plus an `extra` jsonb catch-all for anything a
//                        screen writes that isn't declared (keeps ad-hoc collections and
//                        fields working without a migration).
//   app_settings        key -> jsonb value (useSetting)
//   app_meta            'version': bumped on every write, polled for live sync
//
// Every table has row level security on and no policies. Supabase serves the
// public schema over its own REST API to anyone holding the anon key; this shuts
// that door, while this server, the tables' owner, is not restricted by it.

/** The table-name prefix of the layout this server reads and writes. */
export const PROXIED_PREFIX = "app_c_"

const COLLECTION = /^[A-Za-z][A-Za-z0-9_-]{0,47}$/

export function tableName(collection: string) {
  if (!COLLECTION.test(collection)) throw new AppBackendError("Unknown collection.")
  return `${PROXIED_PREFIX}${collection.toLowerCase().replace(/[^a-z0-9]+/g, "_")}`
}

const META_DDL = `
create table if not exists app_settings (key text primary key, value jsonb, updated_at timestamptz not null default now());
create table if not exists app_meta (key text primary key, value bigint not null default 0);
insert into app_meta (key, value) values ('version', 0) on conflict (key) do nothing;`

/** Covers the tables already there, including ones the data model no longer names. */
const RLS_SWEEP_DDL = `
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = current_schema() and tableowner = current_user and starts_with(tablename, 'app_') loop
    execute format('alter table %I enable row level security', t);
  end loop;
end $$;`

/** Field type -> the real Postgres column type it's given. */
const PG_TYPE: Record<FieldType, string> = {
  string: "text",
  text: "text",
  number: "numeric",
  boolean: "boolean",
  date: "timestamptz",
  datetime: "timestamptz",
  image: "text",
  enum: "text",
  relation: "text",
  list: "text[]",
  json: "jsonb",
  location: "jsonb",
}

// These names are the record's own fixed columns (or the catch-all); a data
// model field with one of these names would collide with them, so it's left
// out of the typed columns and falls back to living in `extra` instead.
const RESERVED_FIELD_NAMES = new Set(["id", "createdAt", "updatedAt", "ownerId", "extra"])
const COLUMN = /^[A-Za-z][A-Za-z0-9_]{0,47}$/

export type EffectiveField = { name: string; column: string; type: FieldType; to?: string; onDelete?: OnDelete; options?: string[] }

/**
 * The data model's fields for one collection, as real (quoted, validated)
 * column names. A field whose name can't be made a safe identifier, or that
 * collides with a reserved column or another field once sanitized, is
 * dropped here (its value still round-trips, just through `extra`) rather
 * than failing the whole sync over one bad field.
 */
export function effectiveFields(fields: DataField[]): EffectiveField[] {
  const out: EffectiveField[] = []
  const seen = new Set<string>()
  for (const f of fields) {
    if (RESERVED_FIELD_NAMES.has(f.name)) continue
    const column = f.name.replace(/-/g, "_")
    if (!COLUMN.test(column) || seen.has(column)) continue
    seen.add(column)
    out.push({ name: f.name, column, type: f.type, ...(f.to ? { to: f.to } : {}), ...(f.onDelete ? { onDelete: f.onDelete } : {}), ...(f.type === "enum" && f.options ? { options: f.options } : {}) })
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
create index if not exists ${table}_created_idx on ${table} (created_at desc);
alter table ${table} enable row level security;`

/** Tables created before access rules existed have no owner column: add it (and its index) in place. */
const ownerDdl = (table: string) => `
alter table ${table} add column if not exists owner_id text;
create index if not exists ${table}_owner_idx on ${table} (owner_id);`

/** The column of a field, holding its empty value in the records already there. A field that must be unique gets none: they would all hold the same. */
export function columnDdl(table: string, f: EffectiveField, unique?: string[][]) {
  const empty = unique?.some((set) => set.includes(f.name)) ? null : emptyValue(f)
  const value = Array.isArray(empty) ? "'{}'" : typeof empty === "string" ? `'${empty.replaceAll("'", "''")}'` : empty
  return `alter table ${table} add column if not exists "${f.column}" ${PG_TYPE[f.type]}${value === null ? "" : ` default ${value}`};`
}

/**
 * Until 2027-01 a location was stored as JSON text inside JSON (see placeholder()), which an app reads as a string with
 * no coordinates: this makes those real points again. Triggers are off meanwhile, so nobody is notified of a change.
 */
export const repairLocationDdl = (table: string, { column }: EffectiveField) => `do $$
begin
  if (select atttypid = 'jsonb'::regtype from pg_attribute where attrelid = '${table}'::regclass and attname = '${column}') then
    if exists (select 1 from ${table} where jsonb_typeof("${column}") = 'string') then
      alter table ${table} disable trigger user;
      update ${table} set "${column}" = ("${column}" #>> '{}')::jsonb where jsonb_typeof("${column}") = 'string' and "${column}" #>> '{}' like '{%}';
      alter table ${table} enable trigger user;
    end if;
  end if;
end $$;`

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
  const casts: Record<FieldType, string> = { string: "", text: "", number: "::numeric", boolean: "::boolean", date: "::timestamptz", datetime: "::timestamptz", image: "", enum: "", relation: "", list: "", json: "", location: "" }
  const backfills = fields.map((f) => {
    const raw = `extra->>'${f.name}'`
    const json = `extra->'${f.name}'`
    // A field left blank (e.g. no expiry date set) stored "" in the old blob; casting "" straight
    // to numeric/boolean/timestamptz errors, so an empty string becomes null instead, same as unset.
    const value =
      f.type === "list"
        ? `case when jsonb_typeof(${json}) = 'array' then array(select jsonb_array_elements_text(${json})) end`
        : f.type === "json" || f.type === "location"
          ? json
          : casts[f.type]
            ? `nullif(${raw}, '')${casts[f.type]}`
            : raw
    return `update ${table} set "${f.column}" = ${value} where "${f.column}" is null and extra ? '${f.name}';`
  })
  return [rename, ...backfills].join("\n")
}

/** Ensures a collection's table has every current field as a real column (new table or an older one). */
async function ensureTable(sql: postgres.Sql, table: string, fields: EffectiveField[], unique?: string[][]) {
  await sql.unsafe(baseDdl(table))
  await sql.unsafe(ownerDdl(table))
  for (const f of fields) await sql.unsafe(columnDdl(table, f, unique))
  await sql.unsafe(migrateLegacyDdl(table, fields))
  for (const f of fields) if (f.type === "location") await sql.unsafe(repairLocationDdl(table, f))
}

/**
 * A collection's table with its relations and unique sets. The table comes first and its foreign keys only once the
 * tables they point at exist, so a relation to its own collection, or two collections pointing at each other, works.
 */
async function ensureCollection(sql: postgres.Sql, model: DataModel | null | undefined, collection: string, done = new Set<string>()) {
  if (done.has(collection)) return
  done.add(collection)
  const c = model?.collections.find((x) => x.name === collection)
  const table = tableName(collection)
  const fields = effectiveFields(c?.fields ?? [])
  const relations = fields.filter((f) => f.type === "relation" && f.to)
  await ensureTable(sql, table, fields, c?.unique)
  for (const f of relations) await ensureCollection(sql, model, f.to!, done)
  for (const f of relations) await sql.unsafe(foreignKeyDdl(table, f, tableName(f.to!)))
  for (const set of c?.unique ?? []) {
    const ddl = uniqueDdl(table, set, fields)
    // Rows from before the constraint may already break it; that must not stop the rest of the schema.
    if (ddl) await sql.unsafe(ddl).catch((e) => console.warn(`unique index on ${table} (${set.join(", ")}) not created:`, e instanceof Error ? e.message : e))
  }
}

/** Collections with the ones others point at first; a self-relation or a cycle just ends the walk where it started. */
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

export type SeedTarget = { table: string; fields: EffectiveField[]; seed: Record<string, unknown>[] }

/**
 * Fills each table that has no rows yet with its collection's sample records. Relations are set in a second pass,
 * once every row exists, so a record can point at one of its own kind (a reply at its comment) or at a collection
 * that points back, whatever order the rows come in.
 */
export async function seedEmpty(sql: postgres.Sql | postgres.TransactionSql, targets: SeedTarget[]) {
  const seeded: SeedTarget[] = []
  for (const t of targets) {
    // The second pass finds each row by its id, so every row needs one before it goes in.
    const seed = t.seed.map((r) => (r.id === undefined || r.id === null ? { ...r, id: randomUUID() } : r))
    if (await insertUnlinked(sql, t.table, t.fields, seed)) seeded.push({ ...t, seed })
  }
  for (const t of seeded) await link(sql, t)
}

/** Inserts the rows with every relation empty; false when the table already had rows. */
async function insertUnlinked(sql: postgres.Sql | postgres.TransactionSql, table: string, fields: EffectiveField[], seed: Record<string, unknown>[]) {
  const [{ n }] = await sql.unsafe<{ n: number }[]>(`select count(*)::int as n from ${table}`)
  if (n !== 0) return false
  const unlinked = Object.fromEntries(fields.filter((f) => f.type === "relation").map((f) => [f.name, null]))
  const stamp = Date.now()
  for (const [i, r] of seed.entries()) {
    const { id, createdAt, updatedAt: _u, ...rest } = r
    const created = typeof createdAt === "string" ? createdAt : new Date(stamp - i * 3_600_000).toISOString()
    const { columns, types, values, extra } = splitRecord(fields, { ...rest, ...unlinked })
    const cols = ["id", "created_at", ...columns.map((col) => `"${col}"`), "extra"]
    const placeholders = ["$1", "$2", ...types.map((type, idx) => placeholder(type, idx + 3)), `$${cols.length}::jsonb`]
    await sql.unsafe(`insert into ${table} (${cols.join(", ")}) values (${placeholders.join(", ")}) on conflict (id) do nothing`, [
      String(id),
      created,
      ...values,
      sql.json(extra as postgres.JSONValue),
    ] as postgres.ParameterOrJSON<never>[])
  }
  return true
}

/** Sets the seeded rows' relations, now that every row they can point at exists. */
async function link(sql: postgres.Sql | postgres.TransactionSql, { table, fields, seed }: SeedTarget) {
  const relations = fields.filter((f) => f.type === "relation")
  for (const r of seed) {
    const sets = relations.map((f) => ({ column: f.column, value: toColumnValue(f.type, r[f.name]) })).filter((x) => x.value !== null)
    if (!sets.length) continue
    await sql.unsafe(`update ${table} set ${sets.map((x, i) => `"${x.column}" = $${i + 1}`).join(", ")} where id = $${sets.length + 1}`, [
      ...sets.map((x) => x.value),
      String(r.id),
    ] as postgres.ParameterOrJSON<never>[])
  }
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
    await sql.unsafe(RLS_SWEEP_DDL)
    const done = new Set<string>()
    for (const c of model.collections) await ensureCollection(sql, model, c.name, done)
    await seedEmpty(
      sql,
      model.collections.map((c) => ({ table: tableName(c.name), fields: effectiveFields(c.fields), seed: c.seed }))
    )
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
  if (holdsDate(type) && (typeof v !== "string" || Number.isNaN(new Date(v).getTime()))) return null
  // Sent as text: a list as the text[] literal Postgres reads, the other two through placeholder()'s cast.
  if (type === "list") return pgTextArray(asList(v) ?? [])
  if (type === "location") {
    const point = asLocation(v)
    return point ? JSON.stringify(point) : null
  }
  if (type === "json") return JSON.stringify(v)
  return v
}

/**
 * Where a value goes in the SQL. JSON says it is text first: for a bare jsonb parameter the driver encodes the value
 * itself, so text that already is JSON would be stored as one string.
 */
const placeholder = (type: FieldType, n: number) => (type === "location" || type === "json" ? `$${n}::text::jsonb` : `$${n}`)

/** A text[] literal: each item quoted, with backslashes and quotes escaped. */
const pgTextArray = (items: string[]) => `{${items.map((x) => `"${x.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`

/** Splits a full record's values into its declared columns (in the model's order) plus anything left over, for an insert. */
function splitRecord(fields: EffectiveField[], values: Record<string, unknown>) {
  const columns: string[] = []
  const types: FieldType[] = []
  const vals: unknown[] = []
  const used = new Set<string>()
  for (const f of fields) {
    used.add(f.name)
    columns.push(f.column)
    types.push(f.type)
    vals.push(toColumnValue(f.type, values[f.name]))
  }
  const extra: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(values)) if (!used.has(k)) extra[k] = v
  return { columns, types, values: vals, extra }
}

/** Same split, but for a partial patch: only the keys actually present move to their column (so an unset field is left alone, not nulled out). */
function splitPatch(fields: EffectiveField[], patch: Record<string, unknown>) {
  const sets: { column: string; type: FieldType; value: unknown }[] = []
  const used = new Set<string>()
  for (const f of fields) {
    if (!(f.name in patch)) continue
    used.add(f.name)
    sets.push({ column: f.column, type: f.type, value: toColumnValue(f.type, patch[f.name]) })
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
    out[f.name] = v === null || v === undefined ? null : f.type === "number" ? Number(v) : holdsDate(f.type) ? new Date(v as string).toISOString() : v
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

  /** The conditions a scope puts on a statement, `t` being the row's alias ("" for none). A `within` field that isn't a column matches nothing. */
  const scopeSql = (collection: string, scope: Scope | undefined, params: unknown[], t: string): string[] => {
    const at = (column: string) => (t ? `${t}.${column}` : column)
    const out: string[] = []
    if (scope?.ownerId) {
      params.push(scope.ownerId)
      out.push(`${at("owner_id")} = $${params.length}`)
    }
    if (scope?.within) {
      const column = scope.within.field === "id" ? "id" : columnOf(collection, scope.within.field)
      params.push(pgTextArray(scope.within.ids))
      const member = column ? `${at(column === "id" ? "id" : `"${column}"`)} = any($${params.length}::text[])` : "false"
      if (scope.within.creator) params.push(scope.within.creator)
      out.push(scope.within.creator ? `(${member} or ${at("owner_id")} = $${params.length})` : member)
    }
    return out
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
          const scoped = scopeSql(collection, scope, params, "t")
          const where = scoped.length ? `where ${scoped.join(" and ")}` : ""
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
        ...Object.fromEntries(fields.map((f) => [f.name, { expr: `t."${f.column}"`, date: holdsDate(f.type) }])),
      }
      try {
        const rows = await withCurrentSchema(collection, () => {
          const params: unknown[] = []
          const select = readSelect(collection, params, scope?.viewerId)
          const { where, orderBy, limit } = compileQuery(q, columns, params, scopeSql(collection, scope, params, "t"))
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
      const { columns, types, values: vals, extra } = splitRecord(fields, clean(values))
      const cols = ["id", ...columns.map((c) => `"${c}"`), ...(ownerId ? ["owner_id"] : []), "extra"]
      const placeholders = ["$1", ...types.map((type, i) => placeholder(type, i + 2)), ...(ownerId ? [`$${types.length + 2}`] : []), `$${cols.length}::jsonb`]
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
      const assigns = sets.map((s, i) => `"${s.column}" = ${placeholder(s.type, i + 2)}`)
      const params: unknown[] = [id, ...sets.map((s) => s.value)]
      if (Object.keys(extraPatch).length) {
        assigns.push(`extra = extra || $${params.length + 1}::jsonb`)
        params.push(sql.json(extraPatch as postgres.JSONValue))
      }
      assigns.push("updated_at = now()")
      // One statement, so "is it theirs" and "change it" can't be separated by someone else's write.
      const where = ["id = $1", ...scopeSql(collection, scope, params, "")].join(" and ")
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
          withCurrentSchema(collection, () => {
            const params: unknown[] = [id]
            return run(`delete from ${table} where ${["id = $1", ...scopeSql(collection, scope, params, "")].join(" and ")} returning id`, params)
          }),
        true
      ).catch((e) => (missingTable(e) ? [] : Promise.reject(e)))
      if (narrows(scope) && !rows.length) throw new AppBackendError("That item no longer exists.", 404)
      await bump(sql)
    },
    async removeOwnedBy(ownerId: string) {
      // Children before parents, so an owned child never blocks an owned parent's delete.
      for (const c of [...parentsFirst(model?.collections ?? [])].reverse()) {
        await guarded(() => withCurrentSchema(c.name, () => run(`delete from ${tableName(c.name)} where owner_id = $1`, [ownerId])), true).catch((e) => {
          if (missingTable(e)) return
          if (e instanceof AppBackendError && e.status === 409) throw new AppBackendError("Your account can't be deleted yet because other people's items still depend on your data.", 409)
          throw e
        })
      }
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
