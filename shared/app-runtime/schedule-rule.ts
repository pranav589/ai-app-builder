// What an app's database does by itself once a record's moment comes. Declared per collection in the data model and
// compiled into the app's database (backend/src/services/app-backend/supabase/schedule-sql.ts), which runs it on a clock:
// app code has no way to, since nobody has the app open at 3 am.

import type { DataCollection, DataField, ScheduleRule } from "./data-model-types"
import { isObject, messageProblems, parseMessage, whoReads } from "./notify-rule"

export const MAX_SCHEDULE = 3
/** How often the database looks, in minutes: a rule's moment is met within this. */
export const SCHEDULE_EVERY_MINUTES = 5
/** A year, either way. */
const MAX_MINUTES = 60 * 24 * 366
const CREATED_AT = "createdAt"
/** Fields a rule can match or set: their values are plain and comparable. */
const VALUE_TYPES = ["string", "text", "number", "boolean", "enum"]
const MAX_VALUES = 3

type Collection = Pick<DataCollection, "name" | "fields" | "access">
type Values = Record<string, string | number | boolean>

const actions = (rule: ScheduleRule) => [rule.notify ? "notify" : "", rule.set ? "set" : "", rule.delete ? "delete" : ""].filter(Boolean)

function valueProblems(key: "match" | "set", values: Values, c: Collection): string[] {
  const entries = Object.entries(values)
  if (!entries.length) return [`"${key}" names no fields.`]
  if (entries.length > MAX_VALUES) return [`"${key}" can name at most ${MAX_VALUES} fields.`]
  return entries.flatMap(([name, value]): string[] => {
    const field: DataField | undefined = c.fields.find((f) => f.name === name)
    if (!field) return [`"${key}" names "${name}", which is not a field of "${c.name}".`]
    if (!VALUE_TYPES.includes(field.type)) return [`"${key}" names "${name}", a ${field.type} field. Only ${VALUE_TYPES.join(", ")} fields can be ${key === "set" ? "set" : "matched"}.`]
    const wanted = field.type === "boolean" || field.type === "number" ? field.type : "string"
    if (typeof value !== wanted) return [`"${key}.${name}" must be a ${wanted}, as "${name}" is a ${field.type} field.`]
    if (field.type === "enum" && field.options?.length && !field.options.includes(String(value))) return [`"${key}.${name}" is "${value}", but "${name}" is one of: ${field.options.join(", ")}.`]
    return []
  })
}

/** Why a rule can't work, in words the AI can act on; empty when it can. */
export function scheduleRuleProblems(rule: ScheduleRule, c: Collection, all: Collection[]): string[] {
  const out: string[] = []
  const at = rule.at.field === CREATED_AT ? undefined : c.fields.find((f) => f.name === rule.at.field)
  if (rule.at.field !== CREATED_AT && at?.type !== "date" && at?.type !== "datetime")
    out.push(`"at.field" is "${rule.at.field}". Use "createdAt" or a date or datetime field of "${c.name}".`)
  const minutes = rule.at.minutes ?? 0
  if (!Number.isInteger(minutes) || Math.abs(minutes) > MAX_MINUTES) out.push(`"at.minutes" must be a whole number of minutes, at most a year either way.`)
  const doing = actions(rule)
  if (doing.length !== 1) out.push(`A rule does exactly one thing: "notify", "set" or "delete"${doing.length ? `, not ${doing.join(" and ")}` : ""}.`)
  if (rule.match) out.push(...valueProblems("match", rule.match, c))
  if (rule.set) out.push(...valueProblems("set", rule.set, c))
  // Setting what it matched on to that same value would set it again every few minutes.
  if (rule.set && rule.match && Object.entries(rule.set).every(([k, v]) => rule.match![k] === v)) out.push(`"set" changes nothing that "match" doesn't already require.`)
  if (rule.notify) out.push(...messageProblems(rule.notify, c, all, false))
  return out
}

const plainValues = (raw: unknown): Values | undefined => {
  if (!isObject(raw)) return undefined
  const entries = Object.entries(raw).filter((e): e is [string, string | number | boolean] => typeof e[1] === "boolean" || Number.isFinite(e[1]) || (typeof e[1] === "string" && e[1].length <= 60))
  return entries.length ? Object.fromEntries(entries) : undefined
}

/** A collection's rules from the AI or an imported project, keeping only those that are well-formed and can work. */
export function parseScheduleRules(raw: unknown, c: Collection, all: Collection[]): ScheduleRule[] {
  return (Array.isArray(raw) ? raw : [])
    .filter(isObject)
    .flatMap((r): ScheduleRule[] => {
      const at = isObject(r.at) && typeof r.at.field === "string" ? { field: r.at.field, ...(r.at.minutes !== undefined && r.at.minutes !== 0 ? { minutes: Number(r.at.minutes) } : {}) } : undefined
      if (!at) return []
      const match = plainValues(r.match)
      const set = plainValues(r.set)
      const notify = isObject(r.notify) ? parseMessage(r.notify) : undefined
      const rule: ScheduleRule = { at, ...(match ? { match } : {}), ...(notify ? { notify } : {}), ...(set ? { set } : {}), ...(r.delete === true ? { delete: true as const } : {}) }
      return scheduleRuleProblems(rule, c, all).length ? [] : [rule]
    })
    .slice(0, MAX_SCHEDULE)
}

const duration = (minutes: number) => {
  const m = Math.abs(minutes)
  return m % 1440 === 0 ? `${m / 1440} day${m === 1440 ? "" : "s"}` : m % 60 === 0 ? `${m / 60} hour${m === 60 ? "" : "s"}` : `${m} minute${m === 1 ? "" : "s"}`
}

/** A rule in plain words for the creator, e.g. 1 hour before startsAt in events, where reminded is false, its owner gets “Starting soon”. */
export function describeScheduleRule(rule: ScheduleRule, collection: string): string {
  const minutes = rule.at.minutes ?? 0
  const field = rule.at.field === CREATED_AT ? "being added" : rule.at.field
  const when = minutes === 0 ? `At ${field}` : `${duration(minutes)} ${minutes < 0 ? "before" : "after"} ${field}`
  const where = rule.match ? `, where ${Object.entries(rule.match).map(([k, v]) => `${k} is ${String(v)}`).join(" and ")}` : ""
  const what = rule.notify
    ? `${rule.notify.to.map(whoReads).join(" and ")} gets “${rule.notify.title}”`
    : rule.set
      ? `${Object.entries(rule.set).map(([k, v]) => `${k} becomes ${String(v)}`).join(" and ")}`
      : "the record is deleted"
  return `${when} in ${collection}${where}, ${what}.`
}
