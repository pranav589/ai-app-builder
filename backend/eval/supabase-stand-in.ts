// Trial (docs/investigative-bug-fixing-plan.md, step 4, option A): a private stand-in for an app's Supabase project, so
// a connected app can run in our checks. The tables, grants and access rules are our own generated SQL on an in-process
// Postgres; this file only imitates the HTTP in front of it, for the requests our generated apps make through
// supabase-js. Anything else is refused and listed in `unsupported`, never guessed at: a wrong imitation would show
// bugs that aren't there.

import { randomUUID } from "node:crypto"
import { PGlite, type Transaction } from "@electric-sql/pglite"

import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { effectiveFields, toColumnValue } from "@/lib/app-backend/postgres-data/data"
import { schemaSql, storageSql } from "@/lib/app-backend/supabase/schema-sql"
import { table } from "@/lib/app-backend/supabase/table-names"

export type Person = { id: string; name: string; email: string; password: string }
export type StandInRequest = { method: string; url: string; headers: Record<string, string>; body: string | null }
export type StandInResponse = { status: number; headers?: Record<string, string>; body?: string }
/** One request the app made: what a developer would look at first. */
export type Call = { who: string; method: string; path: string; status: number; error?: string; rows?: number }

/** What the generated SQL finds in a new Supabase project. */
const PROJECT = `
create role anon; create role authenticated;
grant usage on schema public to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on functions to anon, authenticated;
create schema extensions; create schema auth;
create table auth.users (id uuid primary key, email text unique, password text, raw_user_meta_data jsonb);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
grant usage on schema auth to anon, authenticated;
create schema storage;
create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id serial primary key, bucket_id text, name text);
create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated;
grant insert on storage.objects to anon, authenticated;
grant usage on sequence storage.objects_id_seq to anon, authenticated;
create schema net;
create table net.sent (id bigint generated always as identity primary key, url text, body jsonb);
create table net._http_response (id bigint, status_code int, content text, error_msg text);
create function net.http_post(url text, body jsonb default '{}', params jsonb default '{}', headers jsonb default '{}', timeout_milliseconds int default 5000)
returns bigint language sql as $$ insert into net.sent (url, body) values (url, body) returning id $$;
create schema cron;
create table cron.job (jobname text primary key, schedule text, command text);
create function cron.schedule(job_name text, schedule text, command text) returns bigint language sql as $$
  insert into cron.job values (job_name, schedule, command) on conflict (jobname) do update set schedule = excluded.schedule, command = excluded.command returning 1::bigint $$;
create function cron.unschedule(job_name text) returns boolean language sql as $$ delete from cron.job where jobname = job_name returning true $$;
`

class Unsupported extends Error {}
class Refused extends Error {
  constructor(readonly status: number, readonly body: Record<string, unknown>) {
    super(String(body.message ?? body.msg ?? ""))
  }
}

const ident = (s: string) => {
  if (!/^\w+$/.test(s)) throw new Unsupported(`the name "${s}"`)
  return `"${s}"`
}
const literal = (s: string) => `'${s.replace(/'/g, "''")}'`

/** Splits on commas outside brackets. */
function parts(list: string): string[] {
  const out = [""]
  let depth = 0
  for (const ch of list) {
    if (ch === "(") depth++
    if (ch === ")") depth--
    if (ch === "," && depth === 0) out.push("")
    else out[out.length - 1] += ch
  }
  return out.map((p) => p.trim()).filter(Boolean)
}

/** A select list as one jsonb value built from the row expression `row`. */
function selectSql(list: string, row: string, depth = 0): string {
  const pairs = parts(list).map((item) => {
    const embed = /^(?:(\w+):)?(\w+)!(\w+)\((.*)\)$/s.exec(item)
    if (embed) {
      const [, alias, parent, column, inner] = embed
      const p = `p${depth}`
      return `jsonb_build_object(${literal(alias ?? parent)}, (select ${selectSql(inner, `(${p}.r)`, depth + 1)} from (select t as r from public.${ident(parent)} t) ${p} where (${p}.r).id = ${row}.${ident(column)}))`
    }
    if (item === "*") return `to_jsonb(${row})`
    const plain = /^(?:(\w+):)?(\w+)$/.exec(item)
    if (!plain) throw new Unsupported(`select "${item}"`)
    return `jsonb_build_object(${literal(plain[1] ?? plain[2])}, ${row}.${ident(plain[2])})`
  })
  return pairs.join(" || ") || "'{}'::jsonb"
}

const OPERATORS: Record<string, string> = { eq: "=", neq: "<>", gt: ">", gte: ">=", lt: "<", lte: "<=", like: "like", ilike: "ilike" }
const RESERVED = new Set(["select", "order", "limit", "offset", "columns"])

function whereSql(params: URLSearchParams): string {
  const conditions = [...params].filter(([k]) => !RESERVED.has(k)).map(([column, raw]) => {
    const [, not, op, value] = /^(not\.)?(\w+)\.(.*)$/s.exec(raw) ?? []
    const col = `(r).${ident(column)}`
    const test =
      op === "is" && /^(null|true|false)$/.test(value) ? `${col} is ${value}`
      : op === "in" && /^\([^"]*\)$/.test(value) ? `${col} in (${value.slice(1, -1).split(",").map(literal).join(", ") || "null"})`
      : OPERATORS[op] ? `${col} ${OPERATORS[op]} ${literal(/like/.test(op) ? value.replace(/\*/g, "%") : value)}`
      : null
    if (!test) throw new Unsupported(`the filter ${column}=${raw}`)
    return not ? `not (${test})` : test
  })
  return conditions.length ? ` where ${conditions.join(" and ")}` : ""
}

function orderSql(order: string | null): string {
  if (!order) return ""
  return ` order by ${order.split(",").map((o) => {
    const m = /^(\w+)(?:\.(asc|desc))?(?:\.nulls(first|last))?$/.exec(o)
    if (!m) throw new Unsupported(`order "${o}"`)
    return `(r).${ident(m[1])} ${m[2] ?? "asc"}${m[3] ? ` nulls ${m[3]}` : ""}`
  }).join(", ")}`
}

const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url")
const LIFETIME = 3600 * 24

export class SupabaseStandIn {
  readonly calls: Call[] = []
  readonly unsupported: string[] = []
  private constructor(private db: PGlite, private people: Map<string, Person>) {}

  static async create(model: DataModel, prefix: string, people: Person[]): Promise<SupabaseStandIn> {
    const db = await PGlite.create()
    await db.exec(PROJECT)
    await db.exec(schemaSql(model, prefix))
    await db.exec(storageSql(model))
    const self = new SupabaseStandIn(db, new Map())
    for (const p of people) await self.addPerson(p)
    await self.seed(model, prefix)
    return self
  }

  close = () => this.db.close()
  /** Straight to the tables, past every rule: for a check to see what was really saved. */
  sql = async <T>(query: string) => (await this.db.query<T>(query)).rows

  private async addPerson(p: Person) {
    this.people.set(p.id, p)
    await this.db.query("insert into auth.users values ($1, $2, $3, $4)", [p.id, p.email, p.password, { name: p.name }])
  }

  /** The sample records, owned by nobody, as connecting a real project leaves them. */
  private async seed(model: DataModel, prefix: string) {
    // Parents and children come in any order, and a cycle has none that works.
    await this.db.exec("set session_replication_role = replica")
    for (const c of model.collections) {
      const fields = effectiveFields(c.fields)
      for (const [i, row] of c.seed.entries()) {
        const cols = ["id", "created_at", ...fields.map((f) => f.column)]
        const values = [String(row.id ?? randomUUID()), typeof row.createdAt === "string" ? row.createdAt : new Date(Date.now() - i * 3_600_000).toISOString(), ...fields.map((f) => toColumnValue(f.type, row[f.name]))]
        await this.db.exec(`insert into ${table(c.name, prefix)} (${cols.map((x) => `"${x}"`).join(", ")}) values (${values.map((v) => (v === null || v === undefined ? "null" : literal(String(v)))).join(", ")})`)
      }
    }
    await this.db.exec("set session_replication_role = default")
  }

  /** What supabase-js keeps on the phone for someone signed in. */
  session(p: Person) {
    const now = Math.floor(Date.now() / 1000)
    const user = { id: p.id, aud: "authenticated", role: "authenticated", email: p.email, user_metadata: { name: p.name }, app_metadata: {}, created_at: new Date().toISOString() }
    const token = `${b64({ alg: "none", typ: "JWT" })}.${b64({ sub: p.id, role: "authenticated", email: p.email, exp: now + LIFETIME })}.x`
    return { access_token: token, token_type: "bearer", expires_in: LIFETIME, expires_at: now + LIFETIME, refresh_token: p.id, user }
  }

  private personOf(req: StandInRequest): Person | undefined {
    const [, payload] = (req.headers.authorization ?? "").replace(/^Bearer /, "").split(".")
    try {
      return this.people.get((JSON.parse(Buffer.from(payload, "base64url").toString()) as { sub: string }).sub)
    } catch {
      return undefined
    }
  }

  async handle(req: StandInRequest): Promise<StandInResponse> {
    const url = new URL(req.url)
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*, authorization", "access-control-allow-methods": "*", "access-control-expose-headers": "*" }
    if (req.method === "OPTIONS") return { status: 204, headers: cors }
    const me = this.personOf(req)
    const call: Call = { who: me?.name ?? "signed out", method: req.method, path: url.pathname, status: 200 }
    this.calls.push(call)
    const answer = (status: number, body?: unknown): StandInResponse => {
      call.status = status
      if (Array.isArray(body)) call.rows = body.length
      return { status, headers: { ...cors, "content-type": "application/json" }, body: body === undefined ? "" : JSON.stringify(body) }
    }
    try {
      if (url.pathname.startsWith("/auth/v1/")) return answer(200, await this.auth(url, req, me))
      const rest = /^\/rest\/v1\/(\w+)$/.exec(url.pathname)
      if (rest) return answer(...(await this.rest(rest[1], url.searchParams, req, me)))
      throw new Unsupported(`${req.method} ${url.pathname}`)
    } catch (e) {
      const err = e as Error & { code?: string; detail?: string }
      call.error = err.message
      if (e instanceof Unsupported) {
        this.unsupported.push(err.message)
        return answer(501, { code: "stand-in", message: `This check can't answer ${err.message}` })
      }
      if (e instanceof Refused) return answer(e.status, e.body)
      if (!err.code) throw e
      const status = err.code === "42501" ? (me ? 403 : 401) : err.code === "23505" || err.code === "23503" ? 409 : 400
      return answer(status, { code: err.code, message: err.message, details: err.detail ?? null, hint: null })
    }
  }

  private async auth(url: URL, req: StandInRequest, me: Person | undefined): Promise<unknown> {
    const body = JSON.parse(req.body || "{}") as { email?: string; password?: string; refresh_token?: string; data?: { name?: string } }
    const byEmail = [...this.people.values()].find((p) => p.email === body.email?.toLowerCase())
    switch (`${req.method} ${url.pathname.slice("/auth/v1/".length)}`) {
      case "POST signup": {
        if (byEmail) throw new Refused(422, { code: "user_already_exists", msg: "User already registered" })
        const p = { id: randomUUID(), email: body.email!.toLowerCase(), password: body.password!, name: body.data?.name ?? "" }
        await this.addPerson(p)
        return this.session(p)
      }
      case "POST token": {
        const p = url.searchParams.get("grant_type") === "password" ? (byEmail?.password === body.password ? byEmail : undefined) : this.people.get(body.refresh_token ?? "")
        if (!p) throw new Refused(400, { code: "invalid_credentials", msg: "Invalid login credentials" })
        return this.session(p)
      }
      case "POST logout":
        return {}
      case "GET user":
        if (!me) throw new Refused(401, { code: "no_authorization", msg: "Not signed in" })
        return this.session(me).user
    }
    throw new Unsupported(`${req.method} ${url.pathname}`)
  }

  private async rest(name: string, params: URLSearchParams, req: StandInRequest, me: Person | undefined): Promise<[number, unknown?]> {
    const t = `public.${ident(name)}`
    const wants = (req.headers.prefer ?? "").includes("return=representation")
    const single = (req.headers.accept ?? "").includes("vnd.pgrst.object")
    const where = whereSql(params)
    const tail = `${orderSql(params.get("order"))}${params.get("limit") ? ` limit ${Number(params.get("limit"))}` : ""}${params.get("offset") ? ` offset ${Number(params.get("offset"))}` : ""}`
    const select = selectSql(params.get("select") ?? "*", "(s.r)")
    const rows = await this.db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [me ? JSON.stringify({ sub: me.id, role: "authenticated", email: me.email }) : ""])
      await tx.exec(`set local role ${me ? "authenticated" : "anon"}`)
      if (req.method === "GET") return this.read(tx, `select ${select} as j from (select r from ${t} r${where}${tail}) s`)
      const write = this.writeSql(req, t, where)
      if (!wants) return void (await tx.exec(write))
      const out = await this.read(tx, `with s as (${write} returning r) select ${select} as j from s`)
      // As PostgREST does: a write asked to answer one record is undone when it touched another number of them.
      if (single && out.length !== 1) throw new Refused(406, { code: "PGRST116", message: "Cannot coerce the result to a single JSON object", details: `The result contains ${out.length} rows`, hint: null })
      return out
    })
    if (!rows) return [req.method === "POST" ? 201 : 204]
    if (!single) return [req.method === "POST" ? 201 : 200, rows]
    if (rows.length !== 1) throw new Refused(406, { code: "PGRST116", message: "Cannot coerce the result to a single JSON object", details: `The result contains ${rows.length} rows`, hint: null })
    return [req.method === "POST" ? 201 : 200, rows[0]]
  }

  private async read(tx: Transaction, sql: string) {
    return (await tx.query<{ j: Record<string, unknown> }>(sql)).rows.map((r) => r.j)
  }

  private writeSql(req: StandInRequest, t: string, where: string): string {
    if (req.method === "DELETE") return `delete from ${t} r${where}`
    if (/resolution=/.test(req.headers.prefer ?? "")) throw new Unsupported("an upsert")
    const body = JSON.parse(req.body || "{}") as Record<string, unknown> | Record<string, unknown>[]
    const rows = Array.isArray(body) ? body : [body]
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].map(ident)
    const from = `jsonb_populate_recordset(null::${t}, ${literal(JSON.stringify(rows))}::jsonb) v`
    if (req.method === "POST") return cols.length ? `insert into ${t} as r (${cols.join(", ")}) select ${cols.map((c) => `v.${c}`).join(", ")} from ${from}` : `insert into ${t} as r default values`
    if (req.method === "PATCH") return `update ${t} r set ${cols.map((c) => `${c} = v.${c}`).join(", ")} from ${from}${where}`
    throw new Unsupported(`${req.method} on a table`)
  }
}
