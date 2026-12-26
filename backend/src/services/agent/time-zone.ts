// The creator's timezone, which the sample times the AI writes are given in. Without one a time like "19:30" means
// 19:30 on the creator's phone in the local preview but 19:30 UTC in the app's database.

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

/** "+05:30": the zone's offset from UTC at `now`, as an ISO 8601 time carries it. */
function isoOffset(timeZone: string, now: Date): string {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, timeZoneName: "longOffset" }).formatToParts(now).find((p) => p.type === "timeZoneName")?.value ?? "GMT"
  return name === "GMT" ? "+00:00" : name.replace("GMT", "")
}

/** Today's date where the creator is, and how every sample date and time is to be written so its moment is exact. */
export function sampleClock(timeZone = "UTC", now = new Date()): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(now)
  const offset = isoOffset(timeZone, now)
  return `Today is ${today} in the creator's timezone (${timeZone}, UTC${offset}). Write every "date" and "datetime" value as a full ISO 8601 time with that offset, e.g. ${today}T19:30:00${offset}.`
}
