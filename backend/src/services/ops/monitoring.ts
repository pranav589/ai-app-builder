import * as Sentry from "@sentry/node"

/** One looping bug must not use up the plan's monthly event quota in an hour, so each distinct error is sent this many times per hour. */
const MAX_PER_HOUR = 5
const HOUR_MS = 60 * 60 * 1000

const seen = new Map<string, { count: number; since: number }>()

export function allowReport(key: string, now: number): boolean {
  const entry = seen.get(key)
  if (!entry || now - entry.since >= HOUR_MS) {
    seen.set(key, { count: 1, since: now })
    return true
  }
  entry.count += 1
  return entry.count <= MAX_PER_HOUR
}

const keyOf = (err: unknown) => (err instanceof Error ? `${err.name}:${err.message}` : String(err))

/** Off unless SENTRY_DSN is set, so local development and tests send nothing. */
export function initMonitoring() {
  const dsn = process.env.SENTRY_DSN
  if (!dsn) return
  Sentry.init({
    dsn,
    environment: process.env.NODE_ENV || "development",
    // Errors only. This SDK version collects bodies, headers, cookies and query strings unless told not to, and those
    // carry prompts, session cookies and credentials.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false },
  })
}

export function reportError(err: unknown) {
  if (process.env.SENTRY_DSN && allowReport(keyOf(err), Date.now())) Sentry.captureException(err)
}

export function reportMessage(message: string) {
  if (process.env.SENTRY_DSN && allowReport(message, Date.now())) Sentry.captureMessage(message, "warning")
}
