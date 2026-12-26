// A collection query (docs/relational-data-design.md §7): AND-only filters, up to two sort keys,
// keyset pagination, one level of relation expansion. This file only validates and normalises a
// request against the data model, so every field, operator and size is checked in one place;
// running it (SQL for Postgres providers) lives with each provider. Pure and import-light: the self-host
// export copies it beside app-ops.ts.

import type { DataCollection } from "./data-model-types"

export type Scalar = string | number | boolean | null
export type WhereOps = { eq?: Scalar; ne?: Scalar; gt?: Scalar; gte?: Scalar; lt?: Scalar; lte?: Scalar; in?: Scalar[]; contains?: string; isNull?: boolean }
export type SortKey = { field: string; dir: "asc" | "desc" }
export type Op = "eq" | "ne" | "gt" | "gte" | "lt" | "lte" | "in" | "contains" | "isNull"
export type Clause = { field: string; op: Op; value: Scalar | Scalar[] }

/** What a caller may send. */
export type QueryRequest = {
  where?: Record<string, Scalar | WhereOps>
  sort?: { field: string; dir?: "asc" | "desc" }[]
  limit?: number
  cursor?: string
  expand?: string[]
}

export type NormalizedQuery = {
  where: Clause[]
  sort: SortKey[]
  limit: number
  /** Sort-key values and the id of the last row of the previous page. */
  after?: { values: Scalar[]; id: string }
  expand: string[]
}

export const QUERY_LIMITS = { defaultLimit: 30, maxLimit: 100, maxClauses: 6, maxSort: 2, maxExpand: 3, maxIn: 50, maxText: 200 }

/** Fields every record has besides the declared ones. */
const SYSTEM: Record<string, Kind> = { id: "string", ownerId: "string", createdAt: "date", updatedAt: "date" }
type Kind = "string" | "text" | "number" | "boolean" | "date" | "structured"

const OPS_BY_KIND: Record<Kind, Op[]> = {
  number: ["eq", "ne", "gt", "gte", "lt", "lte", "in", "isNull"],
  date: ["eq", "ne", "gt", "gte", "lt", "lte", "in", "isNull"],
  boolean: ["eq", "ne", "isNull"],
  string: ["eq", "ne", "in", "isNull"],
  text: ["eq", "ne", "in", "contains", "isNull"],
  // A list, JSON value or location isn't one comparable value; a screen filters those itself.
  structured: ["isNull"],
}

function kindOf(c: DataCollection, field: string): Kind | undefined {
  if (field in SYSTEM) return SYSTEM[field]
  const f = c.fields.find((x) => x.name === field)
  if (!f) return undefined
  if (f.type === "number" || f.type === "boolean" || f.type === "date") return f.type
  if (f.type === "datetime") return "date"
  if (f.type === "list" || f.type === "json" || f.type === "location") return "structured"
  // string, enum, image and relation ids compare as plain strings; only free text supports "contains".
  return f.type === "text" || f.type === "string" ? "text" : "string"
}

export type QueryError = { error: string; status: 400 | 401 }

const bad = (error: string): QueryError => ({ error, status: 400 })
const isScalar = (v: unknown): v is Scalar => v === null || ["string", "number", "boolean"].includes(typeof v)

function checkValue(kind: Kind, field: string, v: unknown): string | null {
  if (v === null) return null
  if (kind === "number") return typeof v === "number" && Number.isFinite(v) ? null : `"${field}" takes numbers.`
  if (kind === "boolean") return typeof v === "boolean" ? null : `"${field}" takes true or false.`
  if (typeof v !== "string" || v.length > QUERY_LIMITS.maxText) return `"${field}" takes text of at most ${QUERY_LIMITS.maxText} characters.`
  if (kind === "date" && Number.isNaN(Date.parse(v))) return `"${field}" takes an ISO date such as 2026-11-29T10:00:00Z.`
  return null
}

/** The sort key as the cursor records it, so a cursor from one ordering is never applied to another. */
const signature = (sort: SortKey[]) => sort.map((s) => `${s.field}:${s.dir}`).join(",")

export function encodeCursor(sort: SortKey[], last: Record<string, unknown>): string {
  const values = sort.map((s) => (last[s.field] ?? null) as Scalar)
  return btoa(JSON.stringify({ s: signature(sort), v: values, id: String(last.id) })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function decodeCursor(raw: string, sort: SortKey[]): NonNullable<NormalizedQuery["after"]> | QueryError {
  try {
    const parsed = JSON.parse(atob(raw.replace(/-/g, "+").replace(/_/g, "/"))) as { s?: unknown; v?: unknown; id?: unknown }
    if (parsed.s !== signature(sort) || !Array.isArray(parsed.v) || parsed.v.length !== sort.length || !parsed.v.every(isScalar) || typeof parsed.id !== "string") return bad("That page cursor doesn't match this query.")
    return { values: parsed.v as Scalar[], id: parsed.id }
  } catch {
    return bad("That page cursor isn't valid.")
  }
}

/**
 * Checks `raw` against the collection and returns it in a normalised form, or the first problem.
 * `me` is the signed-in user's id: the value "$me" is allowed for `ownerId` only and is replaced by it.
 */
export function normalizeQuery(c: DataCollection, raw: unknown, me?: string): { query: NormalizedQuery } | QueryError {
  const r = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const where: Clause[] = []

  if (r.where !== undefined) {
    if (!r.where || typeof r.where !== "object" || Array.isArray(r.where)) return bad('"where" must be an object of field filters.')
    for (const [field, cond] of Object.entries(r.where as Record<string, unknown>)) {
      const kind = kindOf(c, field)
      if (!kind) return bad(`"${field}" is not a field of ${c.name}. Fields: ${[...Object.keys(SYSTEM), ...c.fields.map((f) => f.name)].join(", ")}.`)
      const ops: [string, unknown][] = isScalar(cond) ? [["eq", cond]] : cond && typeof cond === "object" && !Array.isArray(cond) ? Object.entries(cond) : []
      if (!ops.length) return bad(`The filter for "${field}" must be a value or an object of operators.`)
      for (const [name, value] of ops) {
        const op = name as Op
        if (!OPS_BY_KIND[kind].includes(op)) return bad(`"${field}" doesn't support "${name}". Use: ${OPS_BY_KIND[kind].join(", ")}.`)
        if (op === "isNull") {
          if (typeof value !== "boolean") return bad(`"isNull" takes true or false.`)
          where.push({ field, op, value })
          continue
        }
        const values = op === "in" ? value : [value]
        if (!Array.isArray(values) || (op === "in" && (values.length === 0 || values.length > QUERY_LIMITS.maxIn))) return bad(`"in" takes a list of 1 to ${QUERY_LIMITS.maxIn} values.`)
        const resolved: Scalar[] = []
        for (const v of values) {
          if (v === "$me") {
            if (field !== "ownerId") return bad('"$me" can only be used with "ownerId".')
            if (!me) return { error: "Sign in to continue.", status: 401 }
            resolved.push(me)
            continue
          }
          const problem = checkValue(kind, field, v)
          if (problem) return bad(problem)
          resolved.push(v as Scalar)
        }
        // "equals null" is "is null", which SQL comparison would never match.
        if ((op === "eq" || op === "ne") && resolved[0] === null) where.push({ field, op: "isNull", value: op === "eq" })
        else where.push({ field, op, value: op === "in" ? resolved : resolved[0] })
      }
    }
    if (where.length > QUERY_LIMITS.maxClauses) return bad(`At most ${QUERY_LIMITS.maxClauses} filters per query.`)
  }

  const rawSort = r.sort === undefined ? [{ field: "createdAt", dir: "desc" }] : r.sort
  if (!Array.isArray(rawSort) || rawSort.length === 0 || rawSort.length > QUERY_LIMITS.maxSort) return bad(`"sort" takes 1 or ${QUERY_LIMITS.maxSort} keys.`)
  const sort: SortKey[] = []
  for (const s of rawSort as { field?: unknown; dir?: unknown }[]) {
    const kind = typeof s?.field === "string" ? kindOf(c, s.field) : undefined
    if (typeof s?.field !== "string" || (kind !== "number" && kind !== "date")) return bad("Sort by createdAt, updatedAt, or a number or date field.")
    if (s.dir !== undefined && s.dir !== "asc" && s.dir !== "desc") return bad('A sort direction is "asc" or "desc".')
    sort.push({ field: s.field, dir: s.dir === "asc" ? "asc" : "desc" })
  }

  let limit = QUERY_LIMITS.defaultLimit
  if (r.limit !== undefined) {
    if (typeof r.limit !== "number" || !Number.isInteger(r.limit) || r.limit < 1 || r.limit > QUERY_LIMITS.maxLimit) return bad(`"limit" is a whole number from 1 to ${QUERY_LIMITS.maxLimit}.`)
    limit = r.limit
  }

  const expand = r.expand === undefined ? [] : r.expand
  if (!Array.isArray(expand) || expand.length > QUERY_LIMITS.maxExpand) return bad(`"expand" takes up to ${QUERY_LIMITS.maxExpand} relation fields.`)
  for (const e of expand) {
    if (!c.fields.some((f) => f.name === e && f.type === "relation")) return bad(`"${String(e)}" is not a relation field of ${c.name}, so it can't be expanded.`)
  }

  let after: NormalizedQuery["after"]
  if (r.cursor !== undefined) {
    if (typeof r.cursor !== "string") return bad('"cursor" must be the nextCursor of a previous page.')
    const decoded = decodeCursor(r.cursor, sort)
    if ("error" in decoded) return decoded
    after = decoded
  }
  return { query: { where, sort, limit, ...(after ? { after } : {}), expand: expand as string[] } }
}
