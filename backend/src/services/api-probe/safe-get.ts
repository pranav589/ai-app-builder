// A GET to a URL a user typed into their prompt, made from our own server. That makes it an SSRF risk, so the
// request only goes to public addresses: the host is resolved here, every address must be public, and the
// connection is made to that resolved address (not re-resolved), which closes the DNS-rebinding gap.

import type { LookupAddress } from "node:dns"
import dns from "node:dns/promises"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import { traceSpan } from "../tracing/context"

const TIMEOUT_MS = 8000
const MAX_BYTES = 64 * 1024
const MAX_REDIRECTS = 3
/** A stream of server-sent events never ends by itself: this many say what it sends. */
const STREAM_EVENTS = 3
const ACCEPT = "application/json, text/*;q=0.8"
export const ACCEPT_EVENTS = "text/event-stream"

export const isEventStream = (contentType: string) => /^text\/event-stream/i.test(contentType)
/** The data of each whole event in a piece of a stream. */
export const eventData = (body: string): string[] =>
  body.split(/\r?\n\r?\n/).slice(0, -1).flatMap((event) => {
    const lines = event.split(/\r?\n/).filter((l) => l.startsWith("data:"))
    return lines.length ? [lines.map((l) => l.slice(5).trim()).join("\n")] : []
  })

/** Safe to show to the model and the user; never carries anything but our own wording. */
export class ProbeError extends Error {}
/** No answer from the address, as opposed to one we refuse to call: worth one more try. */
export class NoAnswerError extends ProbeError {}

export type SafeResponse = { status: number; contentType: string; body: string; truncated: boolean }

export function isPublicAddress(address: string): boolean {
  if (net.isIPv4(address)) {
    const [a, b] = address.split(".").map(Number)
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false
    if (a === 100 && b >= 64 && b <= 127) return false // carrier-grade NAT
    if (a === 169 && b === 254) return false // link-local, incl. the cloud metadata address
    if (a === 172 && b >= 16 && b <= 31) return false
    if (a === 192 && (b === 168 || b === 0)) return false
    if (a === 198 && (b === 18 || b === 19)) return false
    return true
  }
  if (net.isIPv6(address)) {
    const v6 = address.toLowerCase()
    if (v6 === "::" || v6 === "::1") return false
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v6)
    if (mapped) return isPublicAddress(mapped[1])
    if (v6.startsWith("::ffff:")) return false
    return !/^f[cd]/.test(v6) && !/^fe[89ab]/.test(v6)
  }
  return false
}

type Answer = { status: number; headers: http.IncomingHttpHeaders; body: string; truncated: boolean }

/** One stalled connection must not make a working API look dead: a second try goes to the host's next address, if it has one. */
async function once(url: URL, accept: string): Promise<Answer> {
  const addresses = await resolveHost(url)
  try {
    return await request(url, addresses[0], accept)
  } catch (e) {
    if (!(e instanceof NoAnswerError)) throw e
    return request(url, addresses[1] ?? addresses[0], accept)
  }
}

function request(url: URL, target: LookupAddress, accept: string): Promise<Answer> {
  return new Promise((resolveOnce, rejectOnce) => {
    // A total deadline, not an idle one: a server that trickles bytes must not hold the request open.
    let heard: (() => void) | undefined
    const timer = setTimeout(() => {
      heard?.()
      req.destroy(new NoAnswerError("The request timed out."))
    }, TIMEOUT_MS)
    const resolve: typeof resolveOnce = (v) => (clearTimeout(timer), resolveOnce(v))
    const reject = (e: unknown) => (clearTimeout(timer), rejectOnce(e))
    const secure = url.protocol === "https:"
    const options: https.RequestOptions = {
      host: target.address,
      family: target.family,
      port: url.port || undefined,
      path: `${url.pathname}${url.search}`,
      method: "GET",
      // Compressed bodies would be cut mid-stream at the size cap.
      headers: { Host: url.host, Accept: accept, "Accept-Encoding": "identity", "User-Agent": "app-builder-api-probe" },
      servername: net.isIP(url.hostname) ? undefined : url.hostname,
    }
    const req = (secure ? https : http).request(options, (res) => {
      const chunks: Buffer[] = []
      let size = 0
      let truncated = false
      const finish = () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), truncated })
      const stream = isEventStream(String(res.headers["content-type"] ?? ""))
      // What a slow stream said until now is an answer.
      if (stream) heard = finish
      res.on("data", (chunk: Buffer) => {
        size += chunk.length
        chunks.push(chunk)
        if (stream && eventData(Buffer.concat(chunks).toString("utf8")).length >= STREAM_EVENTS) {
          finish()
          req.destroy()
          return
        }
        if (size > MAX_BYTES) {
          truncated = true
          req.destroy()
          finish()
        }
      })
      res.on("end", finish)
      res.on("error", () => reject(new ProbeError("The connection dropped while reading the response.")))
    })
    req.on("error", (e) => reject(e instanceof ProbeError ? e : new NoAnswerError("Couldn't reach that address.")))
    req.end()
  })
}

export async function resolveHost(url: URL): Promise<LookupAddress[]> {
  const hostname = url.hostname.replace(/^\[|\]$/g, "")
  let addresses: LookupAddress[]
  try {
    addresses = await dns.lookup(hostname, { all: true })
  } catch {
    throw new ProbeError("That host name doesn't resolve.")
  }
  if (!addresses.length || !addresses.every((a) => isPublicAddress(a.address))) throw new ProbeError("Only public internet addresses can be fetched.")
  return addresses
}

export async function safeGet(rawUrl: string, accept = ACCEPT): Promise<SafeResponse> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new ProbeError("That isn't a valid URL.")
  }
  for (let hop = 0; ; hop++) {
    if (url.protocol !== "https:" && url.protocol !== "http:") throw new ProbeError("Only http and https URLs can be fetched.")
    if (url.username || url.password) throw new ProbeError("URLs with a login in them can't be fetched.")
    // Without the query: that is where API keys go.
    const target = url
    const res = await traceSpan("step", `GET ${target.host}${target.pathname}`, async (span) => {
      const answer = await once(target, accept)
      span.set({ output: { status: answer.status, bytes: answer.body.length } })
      return answer
    })
    const location = res.headers.location
    if (res.status >= 300 && res.status < 400 && location) {
      if (hop >= MAX_REDIRECTS) throw new ProbeError("Too many redirects.")
      // Each hop is validated again from the top, so a redirect can't lead to an internal address.
      url = new URL(location, url)
      continue
    }
    return { status: res.status, contentType: String(res.headers["content-type"] ?? ""), body: res.body, truncated: res.truncated }
  }
}
