import type { DataCollection } from "@app/shared/app-runtime/data-model-types"
import type { Clause, NormalizedQuery, SortKey } from "@app/shared/app-runtime/query"
import { AppBackendError } from "../contract"

// Turns a validated query (shared/app-runtime/query.ts) into SQL text plus parameters. Pure: the data
// API (app-data.ts) runs it. Field names never reach the SQL as text, only the column expressions the
// caller maps them to, and every value is a parameter. Copied into self-host exports.

/** field name -> the column expression it reads, and whether it is a date (compared at millisecond precision, the precision a cursor carries). */
export type Columns = Record<string, { expr: string; date: boolean }>

const OPERATORS: Record<string, string> = { eq: "=", gt: ">", gte: ">=", lt: "<", lte: "<=" }

export type Compiled = { where: string; orderBy: string; limit: number }

/** `scoped`: the conditions the caller's access rules add, already written against `params`. */
export function compileQuery(q: NormalizedQuery, columns: Columns, params: unknown[], scoped: string[] = []): Compiled {
  const add = (v: unknown) => {
    params.push(v)
    return `$${params.length}`
  }
  const col = (field: string) => {
    const c = columns[field]
    if (!c) throw new AppBackendError(`"${field}" can't be queried.`, 400)
    return c.date ? `date_trunc('milliseconds', ${c.expr})` : c.expr
  }

  const where: string[] = [...scoped]
  for (const c of q.where) where.push(clause(c, col(c.field), add))

  const sort: SortKey[] = q.sort
  if (q.after) {
    // Keyset: rows strictly after the previous page's last row, in the query's own order (nulls last, then id).
    type Key = { expr: string; dir: "asc" | "desc"; value: unknown; nullable: boolean }
    const keys: Key[] = [...sort.map((s, i) => ({ expr: col(s.field), dir: s.dir, value: q.after!.values[i], nullable: true })), { expr: col("id"), dir: "asc" as const, value: q.after.id, nullable: false }]
    const tiers = keys.map((k, i) => {
      const equal = keys.slice(0, i).map((p) => (p.value === null ? `${p.expr} is null` : `${p.expr} = ${add(p.value)}`))
      // Nulls sort last, so after a non-null value come the greater (or lesser) ones and then the nulls; after a null, only ties remain.
      const after = k.value === null ? "false" : `(${k.expr} ${k.dir === "asc" ? ">" : "<"} ${add(k.value)}${k.nullable ? ` or ${k.expr} is null` : ""})`
      return `(${[...equal, after].join(" and ")})`
    })
    where.push(`(${tiers.join(" or ")})`)
  }

  const orderBy = [...sort.map((s) => `${col(s.field)} ${s.dir} nulls last`), `${col("id")} asc`].join(", ")
  return { where: where.length ? `where ${where.join(" and ")}` : "", orderBy: `order by ${orderBy}`, limit: q.limit }
}

function clause(c: Clause, expr: string, add: (v: unknown) => string): string {
  switch (c.op) {
    case "isNull":
      return c.value ? `${expr} is null` : `${expr} is not null`
    case "ne":
      return `${expr} is distinct from ${add(c.value)}`
    case "in":
      return `${expr} in (${(c.value as unknown[]).map(add).join(", ")})`
    case "contains":
      return `${expr} ilike ${add(`%${String(c.value).replace(/[\\%_]/g, "\\$&")}%`)} escape '\\'`
    default:
      return `${expr} ${OPERATORS[c.op]} ${add(c.value)}`
  }
}

/**
 * The extra select columns for a collection's derived fields, as `(<subquery>) as "_d_<name>"`.
 * `tableOf` and `columnOf` map a collection (and one of its fields) to the table and column that hold
 * them; `viewer` is the SQL for the calling user's id (a parameter reference), or null when there is none,
 * in which case "did the caller do this" is simply false.
 */
export function derivedColumns(
  collection: DataCollection,
  tableOf: (collection: string) => string,
  columnOf: (collection: string, field: string) => string | undefined,
  viewer: string | null,
  alias = "t"
): string[] {
  return Object.entries(collection.derived ?? {}).flatMap(([name, d]) => {
    const [childCollection, field] = ("count" in d ? d.count : d.exists).split(".")
    const column = columnOf(childCollection, field)
    if (!column) return []
    const child = tableOf(childCollection)
    const match = `d."${column}" = ${alias}.id`
    if ("count" in d) return [`(select count(*) from ${child} d where ${match})::int as "_d_${name}"`]
    return [viewer ? `exists(select 1 from ${child} d where ${match} and d.owner_id = ${viewer}) as "_d_${name}"` : `false as "_d_${name}"`]
  })
}
