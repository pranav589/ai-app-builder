// Checks the API URLs in a user's request and turns the working ones into a block of real response samples for the
// planner and coder, so a screen and its hook are written against the fields the API actually returns.

import { LIVE_FEED_REFERENCE } from "../app-project/platform-kits"
import { safeFeed } from "./safe-feed"
import { ACCEPT_EVENTS, eventData, isEventStream, ProbeError, safeGet } from "./safe-get"

const MAX_URLS = 3
const MAX_SAMPLE_CHARS = 3000
const MAX_ARRAY_ITEMS = 3
const MAX_STRING = 120
const MAX_DEPTH = 6

export type Probe = {
  url: string
  /** A 2xx answer with data in it, or an API that only wants its key. */
  ok: boolean
  /** It refused a call without a key. */
  needsKey?: true
  /** It keeps sending, instead of answering once. */
  feed?: true
  /** Why it isn't working, in words that can be shown to the user. */
  reason?: string
  /** The `<api>` block for the model: the trimmed response, or what went wrong. */
  block: string
}

const urlsAnywhere = (text: string) => [...new Set((text.match(/(?:https?|wss?):\/\/[^\s<>"'`)\]]+/g) ?? []).map((u) => u.replace(/[.,;:!?]+$/, "")))]

// A link to a reference site ("an app like https://airbnb.com") is not an API to check.
const looksLikeApi = (url: string) => /^wss?:\/\//i.test(url) || /^https?:\/\/(api[.-]|[^/]*json)|\/(api|json|v\d+(\.\d+)?)(\/|\?|$)|\?/i.test(url)

/** The API endpoints in a message: every URL when it says "API" or "endpoint", else the ones that look like one. */
export function urlsIn(text: string): string[] {
  const all = urlsAnywhere(text)
  return (/\b(api|endpoint)\b/i.test(text) ? all : all.filter(looksLikeApi)).slice(0, MAX_URLS)
}

/** Keeps the shape and a few real values: arrays cut to their first items, long strings and deep nesting shortened. */
function trim(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value
  if (value === null || typeof value !== "object") return value
  if (depth >= MAX_DEPTH) return "…"
  if (Array.isArray(value)) return value.slice(0, MAX_ARRAY_ITEMS).map((v) => trim(v, depth + 1))
  return Object.fromEntries(Object.entries(value).slice(0, 40).map(([k, v]) => [k, trim(v, depth + 1)]))
}

const attr = (s: string) => s.replace(/"/g, "&quot;")

const failed = (url: string, reason: string): Probe => ({
  url,
  ok: false,
  reason,
  block: `<api url="${attr(url)}">\nNot working: ${reason}\n</api>`,
})

/** Tested without a key, so a refusal says the API wants one, not that it is broken: the app calls it through its server. */
const needsKey = (url: string, status: number): Probe => ({
  url,
  ok: true,
  needsKey: true,
  block: `<api url="${attr(url)}" status="${status}">\nIt refused a call without a key, so it is an API that needs a key: build it as one. Its real answer wasn't seen, so use the fields its public documentation gives; if you don't know them, ask the person for a sample answer.\n</api>`,
})

const KEY_IN_URL = /[?&](api[_-]?key|key|token|access[_-]?token|secret|auth)=/i
const WANTS_KEY = /\b(unauthori[sz]ed|unauthenticated|forbidden)\b|api[ _-]?key|authentication (is )?required/i
/** The app itself connects to a feed, so a key would ship inside it for anyone to read. */
const FEED_KEY = "It needs a key, and a live feed's key would be readable by anyone who has the app. An ordinary API with a key works, because the app's server keeps it."

const feedBlock = (url: string, kind: string, messages: string[]) => {
  const shown = messages.map((m) => {
    try {
      return JSON.stringify(trim(JSON.parse(m)))
    } catch {
      return m
    }
  })
  const body = shown.map((m) => (m.length > MAX_SAMPLE_CHARS / 3 ? `${m.slice(0, MAX_SAMPLE_CHARS / 3)}…(cut)` : m)).join("\n")
  return `<live-feed url="${attr(url)}" kind="${kind}">\n${body || "It opened and then said nothing: it waits for a subscribe message. Send the one its public documentation gives; if you don't know it, ask the person."}\n</live-feed>`
}

async function probeFeed(url: string): Promise<Probe> {
  if (KEY_IN_URL.test(url)) return failed(url, FEED_KEY)
  const messages = await safeFeed(url)
  if (messages.length && messages.every((m) => m.length < 500 && WANTS_KEY.test(m))) return failed(url, FEED_KEY)
  return { url, ok: true, feed: true, block: feedBlock(url, "WebSocket", messages) }
}

async function probe(url: string): Promise<Probe> {
  if (url.startsWith("wss://")) return probeFeed(url).catch((e) => failed(url, e instanceof ProbeError ? e.message : "It couldn't be reached."))
  if (url.startsWith("ws://")) return failed(url, "It isn't secure, and only wss:// live feeds are supported.")
  if (!url.startsWith("https://")) return failed(url, "It isn't an HTTPS URL, and only HTTPS APIs are supported.")
  try {
    let res = await safeGet(url)
    // Some streams send bare JSON lines without end unless events are asked for, as the app will (Wikipedia's edits).
    if (res.truncated) res = await safeGet(url, ACCEPT_EVENTS).then((r) => (r.status === 200 && isEventStream(r.contentType) ? r : res), () => res)
    if (res.status === 401 || res.status === 403) return needsKey(url, res.status)
    if (res.status < 200 || res.status >= 300) return failed(url, `It answered with status ${res.status}, so it may need a different URL.`)
    if (!res.body.trim()) return failed(url, "It answered with an empty response.")
    if (isEventStream(res.contentType)) return KEY_IN_URL.test(url) ? failed(url, FEED_KEY) : { url, ok: true, feed: true, block: feedBlock(url, "server-sent events", eventData(res.body)) }
    if (/html/i.test(res.contentType)) return failed(url, "It returns a web page, not data. An API URL usually returns JSON.")
    let text = res.body
    let note = ""
    if (/json/i.test(res.contentType) || /^\s*[[{]/.test(res.body)) {
      try {
        text = JSON.stringify(trim(JSON.parse(res.body)), null, 2)
        note = ` note="arrays show their first ${MAX_ARRAY_ITEMS} items"`
      } catch {
        note = res.truncated ? ' note="cut at 64KB, so not valid JSON here"' : ""
      }
    }
    const body = text.length > MAX_SAMPLE_CHARS ? `${text.slice(0, MAX_SAMPLE_CHARS)}\n…(cut)` : text
    return { url, ok: true, block: `<api url="${attr(url)}" status="${res.status}" type="${attr(res.contentType)}"${note}>\n${body}\n</api>` }
  } catch (e) {
    return failed(url, e instanceof ProbeError ? e.message : "It couldn't be fetched.")
  }
}

/** Probes every URL in parallel. Never throws. */
export const probeUrls = (urls: string[]): Promise<Probe[]> => Promise.all(urls.map(probe))

/** What the samples can't show by themselves. Each line is a mistake a build made with them. */
const READING_RULES = `The values in a URL's query are examples. The hook takes the ones that belong to the app as arguments (the person's latitude and longitude, a date, a search) and fetches again when they change; never leave the example's place or date in the code. A time with no zone in it ("2026-12-31T14:00") is UTC, or the place's own time when the URL asks for local time (then the answer gives its UTC offset), never the phone's: turn it into a real moment with that before comparing or scheduling, and pick "now", "tonight" or "today" by comparing times, never by position in the array, and don't show past readings as a forecast.`

/** How app code reads a feed; only in the prompt when there is one. */
const FEED_RULES = `A <live-feed> keeps sending messages by itself (some are shown, one a line). Read it from an app-owned hook (hooks/use<Name>.ts) with useLiveFeed from "@/live-feed" (platform-owned: import it, never rewrite), never with fetch, WebSocket, EventSource or a timer. It reconnects, pauses in the background and limits redraws. Its API, verbatim:
${LIVE_FEED_REFERENCE}
- Example: useLiveFeed("wss://…", { initial: null as Price | null, on: (last, m: Ticker) => (m.s === "BTCUSDT" ? { value: Number(m.c), at: m.E } : last) }). Annotate the message with a type of only the fields you use, all optional, and check them: feeds also send greetings and status messages, for which on returns data itself.
- A list fed by a busy feed (every edit, trade or post anywhere) gets dozens of items a second: its rows are replaced before anyone can read them. Give it pace: 1500, and leave out in on what the app isn't about, so a skipped message is never one it needed. A single value gets no pace.
- Keep little: the latest value, or the last 20 to 50 items ([item, ...list].slice(0, 30)). Convert numbers sent as text with Number(). Nothing from a feed is saved in a collection.
- Build a part of the address that depends on the person's choice in the hook, lower case where the example is.
- The screen shows a loading state while isLoading, the error's message while error is set, and, when isLive is false after data came, a quiet "Reconnecting…" beside the last value: never call an old value live.`

const rulesFor = (probes: Probe[]) => (probes.some((p) => p.feed) ? `${READING_RULES}\n${FEED_RULES}` : READING_RULES)

/** The prompt block for the working probes' real responses, or "" when none worked. */
export function samplesBlock(probes: Probe[]): string {
  const working = probes.filter((p) => p.ok)
  if (!working.length) return ""
  return `Live responses fetched just now from the API URLs the person gave or agreed to. Plan and write against exactly these fields, and handle any of them being missing. ${rulesFor(working)}\n${working.map((p) => p.block).join("\n")}\n`
}

/**
 * The block for the URLs in `text`. For a build, `workingOnly` leaves out the ones that failed: the person has
 * already been told about those and chose a different way forward (a new URL, or sample data), and a failed
 * URL left in would send the coder back to it. An edit keeps them, so the coder asks rather than guesses.
 * `agreed` are the plan's URLs, which the person said yes to without writing them.
 */
export async function apiSamplesFor(text: string, opts: { workingOnly?: boolean; agreed?: string[] } = {}): Promise<string> {
  const urls = [...new Set([...(opts.agreed ?? []), ...urlsIn(text)])]
  if (!urls.length) return ""
  const probes = await probeUrls(urls)
  if (opts.workingOnly) return samplesBlock(probes)
  const header = `Live responses fetched just now from the URLs in the request. Write the hook's types and parsing against exactly these fields, and handle any of them being missing. A URL marked not working can't be built against: ask the user for a working one. ${rulesFor(probes)}\n`
  return `${header}${probes.map((p) => p.block).join("\n")}\n`
}
