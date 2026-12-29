import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { effectiveFields } from "../../postgres-data/data"
import { directTableName } from "../table-names"

// A select list or a field-to-column map is a string to the type checker, so a column spelled wrong (the model likes
// to snake_case "ownerName" into "owner_name") passes every check and fails only on the phone, where the query errors
// and the screen shows nothing. The columns are known from the data model, so they are checked here.

const SYSTEM = ["id", "created_at", "updated_at", "owner_id", "extra"]

function tableColumns(model: DataModel, prefix: string): Map<string, Set<string>> {
  return new Map(
    model.collections.map((c) => [directTableName(c.name, prefix), new Set([...SYSTEM, ...effectiveFields(c.fields).map((f) => f.column), ...Object.keys(c.derived ?? {})])])
  )
}

/** The columns a select list names at its top level; embedded parents ("book_:books!book(...)") are another table's. */
function selected(list: string): string[] {
  let flat = list
  for (let prev = ""; prev !== flat; ) [prev, flat] = [flat, flat.replace(/[\w:!]*\([^()]*\)/g, "")]
  return flat
    .split(",")
    .map((t) => t.trim().replace(/::\w+$/, ""))
    .filter((t) => t && t !== "*")
    .map((t) => t.slice(t.lastIndexOf(":") + 1))
}

/** Every (table, column) the code names: `.from("t").select("...")` chains, and a generated hook's TABLE, SELECT and COLUMNS. */
function named(code: string): { table: string; column: string }[] {
  const out: { table: string; column: string }[] = []
  for (const m of code.matchAll(/\.from\(\s*["'`](\w+)["'`]\s*\)\s*\.select\(\s*["'`]([^"'`]*)["'`]/g)) out.push(...selected(m[2]).map((column) => ({ table: m[1], column })))
  const table = /const TABLE = "(\w+)"/.exec(code)?.[1]
  if (!table) return out
  const select = /const SELECT = "([^"]*)"/.exec(code)?.[1]
  if (select) out.push(...selected(select).map((column) => ({ table, column })))
  const columns = /const COLUMNS[^=]*=\s*(\{[^}]*\})/.exec(code)?.[1]
  try {
    if (columns) out.push(...Object.values(JSON.parse(columns) as Record<string, string>).map((column) => ({ table, column })))
  } catch {
    // Not the generated JSON form: nothing to read.
  }
  return out
}

export function columnProblems(code: string, model: DataModel, prefix: string): string[] {
  const tables = tableColumns(model, prefix)
  const seen = new Set<string>()
  return named(code).flatMap(({ table, column }) => {
    const known = tables.get(table)
    if (!known || known.has(column) || seen.has(`${table}.${column}`)) return []
    seen.add(`${table}.${column}`)
    return [`The table "${table}" has no column "${column}". Its columns are ${[...known].join(", ")}: a field's column is spelled exactly as the field (only "-" becomes "_"), so never snake_case a camelCase name.`]
  })
}
