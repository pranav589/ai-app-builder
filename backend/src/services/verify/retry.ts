/** A gateway outage or rate limit (5xx, 429) or a dropped connection: worth waiting out, unlike a rejected request. */
export function isGatewayError(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status
  if (typeof status === "number") return status >= 500 || status === 429
  const message = error instanceof Error ? error.message : String(error)
  // The SDK's wrapped errors only keep the status in the message ("500 Internal Server Error").
  return /^\s*(5\d\d|429)\b/.test(message) || /connection error|ECONNRESET|ETIMEDOUT|fetch failed/i.test(message)
}

const GATEWAY_BACKOFF_MS = [3_000, 10_000, 30_000]

/**
 * How long to wait before retry number `attempt` (1-based, the call that just failed), or null to give up.
 * Gateway outages last longer than a couple of seconds, so they get more and longer waits; anything else
 * keeps the old two quick retries.
 */
export function retryDelayMs(attempt: number, error: unknown): number | null {
  if (isGatewayError(error)) return GATEWAY_BACKOFF_MS[attempt - 1] ?? null
  return attempt >= 3 ? null : 1000 * attempt
}
