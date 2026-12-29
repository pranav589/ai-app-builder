import type { DataModel } from "@app/shared/app-runtime/data-model"
import { holdsDate } from "@app/shared/app-runtime/field-values"

// The creator's timezone, which the sample times the AI writes are read in. Every stored time is UTC, the same moment
// on every phone; the app shows it in the phone's own timezone ("@/format"). The AI writes the creator's clock time
// ("7am"), and the conversion to UTC is done here, since a model gets timezone arithmetic wrong.

/** A timezone name the runtime knows ("Asia/Kolkata"), or undefined. */
export function ianaTimeZone(raw: unknown): string | undefined {
  if (typeof raw !== "string" || !raw || raw.length > 64) return undefined
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: raw })
    return raw
  } catch {
    return undefined
  }
}

/** The zone's offset from UTC at `at`, in minutes (330 for India). */
function offsetMinutes(timeZone: string, at: Date): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(at).find((p) => p.type === "timeZoneName")?.value ?? "GMT"
  const m = /GMT([+-])(\d{2}):(\d{2})/.exec(name)
  return m ? (m[1] === "-" ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3])) : 0
}

/** Today's date where the creator is, and how every sample date and time is to be written. */
export function sampleClock(timeZone = "UTC", now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now)
  return `Today is ${today} in the creator's timezone (${timeZone}). Write every "datetime" value as the creator's own clock time with no offset, e.g. ${today}T19:30:00 for 7:30 pm today; it is stored in UTC for you. A "date" is just the day, e.g. ${today}.`
}

// The clock time, and the offset the AI gave it, if any.
const TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/

/**
 * One sample time as a UTC ISO string. The AI is asked for the creator's clock time with no offset; one written with
 * UTC's offset is read the same way, as "7am" from a creator who isn't on UTC never means 07:00 UTC (and the data model
 * pins a time with no offset to UTC before this sees it). Any other offset already names an exact moment.
 */
function toUtc(value: string, timeZone: string): string {
  const m = TIME.exec(value)
  if (!m) return value
  const zone = m[7]
  if (zone && !/^(Z|[+-]00:?00)$/.test(zone)) return new Date(value).toISOString()
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0))
  // The offset at that moment, so a sample time across a daylight-saving change still lands on its clock time.
  return new Date(wall - offsetMinutes(timeZone, new Date(wall - offsetMinutes(timeZone, new Date(wall)) * 60_000)) * 60_000).toISOString()
}

/**
 * The sample times of the AI's newly written collections (`only`, else all), read as the creator's clock time and
 * stored as the UTC moment each one is. Only once per seed: a stored UTC time read again would move by the offset.
 */
export function seedsToUtc(data: DataModel, timeZone = "UTC", only?: string[]): DataModel {
  const collections = data.collections.map((c) => {
    const times = c.fields.filter((f) => holdsDate(f.type)).map((f) => f.name)
    if (!times.length || (only && !only.includes(c.name))) return c
    const seed = c.seed.map((record) => {
      let next = record
      for (const name of times) {
        const value = record[name]
        if (typeof value === "string" && TIME.test(value)) next = { ...next, [name]: toUtc(value, timeZone) }
      }
      return next
    })
    return { ...c, seed }
  })
  return { ...data, collections }
}
