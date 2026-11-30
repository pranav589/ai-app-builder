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

/**
 * The AI gateway cuts a request that is still generating after about 30 seconds and answers an empty
 * 500 (measured: output up to ~5,000 tokens at ~200 tokens/s returns, 6,500 or more dies at 30s, streaming
 * or not). Resending the same request fails the same way, so a 5xx that arrives near that mark means "your
 * reply was too long", not "the gateway is down". The SDK client also retries once by itself, so one failed call
 * usually shows up here after about 60s (two cut-off requests), not 30s. A real outage answers in seconds, and a
 * rate limit (429) is never this.
 */
export function looksLikeCutoff(error: unknown, elapsedMs: number): boolean {
  const status = (error as { status?: unknown } | null)?.status
  const message = error instanceof Error ? error.message : String(error)
  if (status === 429 || /^\s*429\b/.test(message)) return false
  return isGatewayError(error) && elapsedMs >= 25_000 && elapsedMs <= 100_000
}

/** Sent in place of a plain retry after a cutoff: the same change, written small enough to finish in time. */
export const COMPACT_NUDGE =
  "Your last attempt was cut off because it took too long to write (the AI provider stops a reply after about 30 seconds, roughly 5,000 tokens of code). Make the same change again, written much smaller: put the screen's parts into small files under components/<screen-id>/ (one component per file, each under 120 lines) and keep the screen file itself under 120 lines. Keep only the data and styling the screen needs, no long comments, no repeated blocks. Call the same tools."
