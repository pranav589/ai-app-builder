// Listens to a public WebSocket feed for a moment, from our own server, to see that it works and what it sends. Like
// safe-get.ts it only connects to public addresses, and to the very address that was checked.

import type { LookupFunction } from "node:net"
import WebSocket from "ws"

import { traceSpan } from "../tracing/context"
import { NoAnswerError, ProbeError, resolveHost } from "./safe-get"

const TIMEOUT_MS = 8000
/** After the first message the next ones are only a bonus. */
const MORE_MS = 2500
const MAX_MESSAGES = 3
const MAX_BYTES = 256 * 1024

/** The first text messages, none when it opened and said nothing. `hello` is sent once it is open. Throws a ProbeError when it can't be used. */
export async function safeFeed(rawUrl: string, hello?: string): Promise<string[]> {
  let url: URL
  try {
    url = new URL(rawUrl)
  } catch {
    throw new ProbeError("That isn't a valid URL.")
  }
  if (url.protocol !== "wss:") throw new ProbeError("Only secure live feeds (wss://) are supported.")
  if (url.username || url.password) throw new ProbeError("URLs with a login in them can't be used.")
  const [first, second] = await resolveHost(url)
  return traceSpan("step", `listen ${url.host}${url.pathname}`, async (span) => {
    const messages = await listen(url, first, hello).catch((e) => {
      if (!(e instanceof NoAnswerError)) throw e
      return listen(url, second ?? first, hello)
    })
    span.set({ output: { messages: messages.length } })
    return messages
  })
}

function listen(url: URL, address: { address: string; family: number }, hello: string | undefined): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const messages: string[] = []
    let open = false
    const lookup: LookupFunction = (_host, options, done) => (options.all ? done(null, [address]) : done(null, address.address, address.family))
    // A redirect isn't followed (ws's default): it could lead to an address that wasn't checked.
    const socket = new WebSocket(url, { lookup, handshakeTimeout: TIMEOUT_MS, maxPayload: MAX_BYTES })
    const finish = (problem?: ProbeError) => {
      clearTimeout(timer)
      socket.terminate()
      if (problem && !messages.length) reject(problem)
      else resolve(messages)
    }
    let timer = setTimeout(() => finish(open ? undefined : new NoAnswerError("The connection timed out.")), TIMEOUT_MS)
    socket.on("open", () => {
      open = true
      if (hello !== undefined) socket.send(hello)
    })
    socket.on("message", (data, isBinary) => {
      if (isBinary) return finish(new ProbeError("It sends binary data, and only text or JSON is supported."))
      messages.push(String(data))
      if (messages.length >= MAX_MESSAGES) return finish()
      if (messages.length > 1) return
      clearTimeout(timer)
      timer = setTimeout(() => finish(), MORE_MS)
    })
    socket.on("unexpected-response", (_req, res) => finish(new ProbeError(res.statusCode === 401 || res.statusCode === 403 ? "It refused a connection without a key." : `It refused the connection with status ${res.statusCode}.`)))
    socket.on("close", () => finish(new ProbeError("It closed the connection without sending anything.")))
    socket.on("error", () => finish(new NoAnswerError("Couldn't reach that address.")))
  })
}
