// Which of a collection's records the phone reminds the person about, and when. Declared in the data model (or worked
// out from the field names when it wasn't) and compiled into the app's root layout (shared/manifest/reminders.ts), so
// reminders never depend on a screen remembering to schedule them.

import type { DataField, ReminderRule } from "./data-model-types"

type Fields = Pick<DataField, "name" | "type">[]

const REMINDER_SWITCH = /remind|notif|alert|alarm/i
const FINISHED = /^(is)?(done|completed?|finished|archived|cancell?ed|paid|taken|returned)$/i
const ofType = (fields: Fields, ...types: string[]) => fields.filter((f) => types.includes(f.type))

/** Why a declared rule can't work, in words the AI can act on; empty when it can. */
export function reminderRuleProblems(rule: ReminderRule, fields: Fields): string[] {
  const out: string[] = []
  const needs = (key: string, name: string | undefined, ...types: string[]) => {
    if (name === undefined) return
    const field = fields.find((f) => f.name === name)
    if (!field) out.push(`"${key}" names "${name}", which is not a field of this collection.`)
    else if (!types.includes(field.type)) out.push(`"${key}" must name a ${types.join(" or ")} field; "${name}" is a ${field.type}.`)
  }
  if (!rule.time === !rule.date) out.push(`Give exactly one of "time" (a string field holding "HH:mm", repeats) and "date" (a date field, fires once).`)
  needs("time", rule.time, "string")
  needs("days", rule.days, "string", "list")
  needs("date", rule.date, "date", "datetime")
  needs("on", rule.on, "boolean")
  needs("skip", rule.skip, "boolean")
  if (typeof rule.minutesBefore === "string") needs("minutesBefore", rule.minutesBefore, "number")
  if (rule.days && !rule.time) out.push(`"days" only goes with "time".`)
  if (rule.minutesBefore !== undefined && !rule.date) out.push(`"minutesBefore" only goes with "date".`)
  return out
}

/** The rule a collection's field names spell out: a reminder switch next to a time or a date. Undefined when there is none. */
export function inferReminderRule(fields: Fields): ReminderRule | undefined {
  const on = ofType(fields, "boolean").find((f) => REMINDER_SWITCH.test(f.name))?.name
  if (!on) return undefined
  const skip = ofType(fields, "boolean").find((f) => FINISHED.test(f.name))?.name
  const times = ofType(fields, "string").filter((f) => /time/i.test(f.name))
  const time = (times.find((f) => REMINDER_SWITCH.test(f.name)) ?? times[0])?.name
  const dates = ofType(fields, "date", "datetime")
  const date = (dates.find((f) => REMINDER_SWITCH.test(f.name)) ?? dates[0])?.name
  // A date with a separate time of day can't be told apart from a daily time with a start date, so the AI has to say.
  if (time && date) return undefined
  if (time) {
    const days = ofType(fields, "string", "list").find((f) => /^(week)?days$|^(reminder|repeat)(week)?days$/i.test(f.name))?.name
    // A daily thing that is done today still wants its reminder tomorrow, so "done" doesn't stop it.
    return { time, on, ...(days ? { days } : {}) }
  }
  return date ? { date, on, ...(skip ? { skip } : {}) } : undefined
}

const text = (v: unknown, max: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined)

/** A rule from the AI, keeping only what is well-formed and fits the fields; undefined when nothing usable is left. */
export function parseReminderRule(raw: unknown, fields: Fields): ReminderRule | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const minutesBefore = typeof r.minutesBefore === "number" && r.minutesBefore >= 0 ? Math.round(r.minutesBefore) : text(r.minutesBefore, 40)
  const rule = JSON.parse(
    JSON.stringify({ time: text(r.time, 40), days: text(r.days, 40), date: text(r.date, 40), minutesBefore, on: text(r.on, 40), skip: text(r.skip, 40), title: text(r.title, 80), body: text(r.body, 160), opens: text(r.opens, 60) })
  ) as ReminderRule
  return reminderRuleProblems(rule, fields).length ? undefined : rule
}
