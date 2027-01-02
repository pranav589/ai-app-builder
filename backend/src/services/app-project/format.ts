// The formatting helpers every screen of a generated app shares ("format/index.ts", imported as "@/format"), a platform
// file like the kits. Screens are written in parallel, so before this each one wrote its own timeAgo, dayKey or money
// formatter (27 of 98 apps had the same helper twice), and two screens of one app could show a date two ways.

export const FORMAT_PATH = "format/index.ts"

export const FORMAT_SOURCE = `// Platform module: dates, money and names, formatted the same way on every screen. Import, never rewrite.

// #region props
/** A date, a timestamp in ms, or an ISO string such as a record's createdAt. */
export type DateInput = Date | number | string

/** "2026-12-26" in the phone's own time zone: the key for "one per day" data (a habit's check-ins, a daily log). */
export function dayKey(date: DateInput = new Date()): string {
  const d = toDate(date)
  return \`\${d.getFullYear()}-\${pad(d.getMonth() + 1)}-\${pad(d.getDate())}\`
}

/** Midnight at the start of that day, in the phone's time zone. */
export function startOfDay(date: DateInput = new Date()): Date {
  const d = toDate(date)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate())
}

/** Midnight at the start of that week; weeks start on Monday unless weekStartsOn is 0 (Sunday). */
export function startOfWeek(date: DateInput = new Date(), weekStartsOn: 0 | 1 = 1): Date {
  const d = startOfDay(date)
  d.setDate(d.getDate() - ((d.getDay() - weekStartsOn + 7) % 7))
  return d
}

/** Whether two moments fall on the same calendar day. */
export function sameDay(a: DateInput, b: DateInput): boolean {
  return dayKey(a) === dayKey(b)
}

/** Whole calendar days from a to b: 1 from today to tomorrow, -1 to yesterday; nights of a stay from check-in to check-out. */
export function daysBetween(a: DateInput, b: DateInput): number {
  return Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 86_400_000)
}

/** "just now", "5m ago", "3h ago", "yesterday", "4d ago", then the date ("Dec 2"): for posts, comments and activity. */
export function timeAgo(date: DateInput, now: DateInput = new Date()): string {
  if (isMissing(date)) return ""
  const seconds = Math.round((toDate(now).getTime() - toDate(date).getTime()) / 1000)
  if (seconds < 60) return "just now"
  if (seconds < 3600) return \`\${Math.floor(seconds / 60)}m ago\`
  const days = daysBetween(date, now)
  if (days < 1) return \`\${Math.floor(seconds / 3600)}h ago\`
  if (days === 1) return "yesterday"
  if (days < 7) return \`\${days}d ago\`
  return formatDate(date)
}

/** "Dec 26" ("Dec 26, 2025" in another year), "Fri, Dec 26" with style "weekday", "Friday, December 26, 2026" with style "long". */
export function formatDate(date: DateInput, style: "short" | "weekday" | "long" = "short"): string {
  if (isMissing(date)) return ""
  const d = toDate(date)
  const otherYear = d.getFullYear() !== new Date().getFullYear()
  const options: Intl.DateTimeFormatOptions =
    style === "long"
      ? { weekday: "long", month: "long", day: "numeric", year: "numeric" }
      : { ...(style === "weekday" && { weekday: "short" }), month: "short", day: "numeric", ...(otherYear && { year: "numeric" }) }
  return d.toLocaleDateString(undefined, options)
}

/** "9:30 AM" (or "09:30", as the phone is set). */
export function formatTime(date: DateInput): string {
  if (isMissing(date)) return ""
  return toDate(date).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
}

/** "$1,240.50", "₹1,240" (whole amounts drop the cents). currency is an ISO code: "USD", "INR", "EUR"; use the same one on every screen. */
export function formatMoney(amount: number, currency: string): string {
  const whole = Number.isInteger(amount)
  return new Intl.NumberFormat(undefined, { style: "currency", currency, minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 }).format(amount)
}

/** "1,240" or "1.2k" with compact: counts of likes, followers, steps. */
export function formatNumber(value: number, compact = false): string {
  // By hand, not Intl's compact notation: Hermes doesn't support it on every Android version.
  const size = Math.abs(value)
  if (!compact || size < 1000) return new Intl.NumberFormat().format(value)
  const [unit, base]: [string, number] = size >= 1e9 ? ["B", 1e9] : size >= 1e6 ? ["M", 1e6] : ["k", 1e3]
  return \`\${Number((value / base).toFixed(1))}\${unit}\`
}

/** The count and the word together: pluralize(3, "habit", "habits") is "3 habits", so never write the count before it. Always give both words: pluralize(n, "glass", "glasses"). */
export function pluralize(n: number, singular: string, plural: string): string {
  // Code written before the plural was required still runs without one.
  return \`\${formatNumber(n)} \${n === 1 ? singular : plural ?? singular + "s"}\`
}

/** "AB" from "Ada Byron", "A" from "ada": for an Avatar with no photo. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase()
}
// #endregion props

// A date cleared, or never given to a record older than the field, is null whatever its type says: 1 January 1970 otherwise.
function isMissing(date: unknown): boolean {
  return date === null || date === undefined || date === ""
}

function toDate(date: DateInput): Date {
  if (date instanceof Date) return date
  // new Date("2026-12-26") is midnight UTC, the day before in the Americas: a day key is read as local midnight.
  const day = typeof date === "string" ? /^(\\d{4})-(\\d{2})-(\\d{2})$/.exec(date) : null
  return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(date)
}

function pad(n: number): string {
  return String(n).padStart(2, "0")
}
`
