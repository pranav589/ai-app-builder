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
 * The AI gateway cuts a request that isn't streamed after about 30 seconds of generating and answers an empty
 * 500. Claude calls are always streamed (agent/messages-api.ts), so this is left for the other models. Resending the same request fails the same way, so a 5xx that arrives near that mark means "your
 * reply was too long", not "the gateway is down". The coder's client doesn't retry on its own (agent/config.ts),
 * so the failure shows up here at about 30s. A real outage answers in seconds, and a rate limit (429) is never this.
 */
export function looksLikeCutoff(error: unknown, elapsedMs: number): boolean {
  const status = (error as { status?: unknown } | null)?.status
  const message = error instanceof Error ? error.message : String(error)
  if (status === 429 || /^\s*429\b/.test(message)) return false
  return isGatewayError(error) && elapsedMs >= 25_000 && elapsedMs <= 100_000
}

/** A change that stayed too long for one reply after every smaller rewrite: sending it again would only be slow and fail the same way. */
export class ChangeTooLongError extends Error {}

/**
 * Sent in place of a plain retry when a reply came to nothing because it was too long: "time", the gateway's cutoff
 * above, or "length", our own limit on a reply's size, which has room for a change to several screens. After a cutoff: the same change, written small enough to finish in time. What
 * counts is the total across every file in the reply (splitting one long file into several saves no time), and the
 * first rewrite alone wasn't small enough to stop a second cutoff, so the second asks for less again.
 */
export const compactNudge = (attempt: number, why: "time" | "length" = "time") => {
  if (why === "length")
    return `Your last attempt was too long and was cut off before it was finished, so none of it was used. Make the same change again, all of it, in ${attempt > 1 ? "about 6,000" : "about 12,000"} tokens in total: change existing files with edit_file and short hunks instead of writing them out again, and move what several screens repeat into one component. Call the same tools.`
  const budget = attempt > 1 ? "about 2,000 tokens (roughly 120 lines of code) in total" : "about 3,500 tokens (roughly 200 lines of code) in total"
  return `Your last attempt was cut off because it took too long to write (the AI provider stops a reply after about 30 seconds). Make the same change again, written much smaller: ${budget}, counting every file you write. Splitting into more files does not help; write less. Keep only what the screen needs: at most 4 items in any list of sample data, one simple version of each section, a plain chart made of Views instead of a drawn one, no long comments, no repeated blocks. Call the same tools.`
}
