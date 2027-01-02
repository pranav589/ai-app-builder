// Real answers from the public APIs an app reads, for playing its user flows: a city search can't be proved without
// them, and was reported as broken in an app where it worked. The page itself still has no network. A request to a
// service one of the app's hooks reads (all of them given or agreed to, see gates/agreed-apis.ts) is made by safeGet,
// which only reaches public addresses.

import type { Workspace } from "@app/shared/verify/types"
import { safeFeed } from "../api-probe/safe-feed"
import { ACCEPT_EVENTS, safeGet, type SafeResponse } from "../api-probe/safe-get"
import { addressesIn, hostOf } from "./gates/agreed-apis"
import type { Phone } from "./gates/responsive"

/** A feed that has to be asked is asked as soon as it opens. */
const SAYS_HELLO_MS = 300

/** Requests of one flow with no usable answer (yet): what it didn't find on screen then says nothing about the app. */
export type Unanswered = { count: number }

/** For one play of an app's flows: each address is asked once, however many flows and screens read it. */
export function liveAnswers(ws: Workspace) {
  const hosts = new Set(Object.entries(ws.files).flatMap(([p, code]) => addressesIn(p, code).map((a) => hostOf(a.url))))
  const heard = new Map<string, Promise<string[]>>()
  const listen = (url: string, hello?: string) => {
    const key = `${url} ${hello ?? ""}`
    if (!heard.has(key)) heard.set(key, safeFeed(url, hello).catch(() => []))
    return heard.get(key)!
  }
  const asked = new Map<string, Promise<SafeResponse | null>>()
  const ask = (url: string, accept?: string) => {
    if (!asked.has(url)) asked.set(url, (accept === ACCEPT_EVENTS ? safeGet(url, accept) : safeGet(url)).then((r) => (r.truncated || r.status >= 500 || r.status === 429 ? null : r), () => null))
    return asked.get(url)!
  }
  return async (phone: Phone): Promise<Unanswered> => {
    const unanswered: Unanswered = { count: 0 }
    if (!hosts.size) return unanswered
    await phone.context.route(
      (url) => hosts.has(url.host),
      async (route) => {
        if (route.request().method() !== "GET") return route.abort()
        unanswered.count++
        const r = await ask(route.request().url(), route.request().headers().accept)
        // The page may be closed by the time a slow service answers.
        if (!r) return route.abort().catch(() => {})
        await route.fulfill({ status: r.status, contentType: r.contentType, headers: { "Access-Control-Allow-Origin": "*" }, body: r.body }).catch(() => {})
        unanswered.count--
      }
    )
    // A live feed says what the real one just said, once: to its subscribe message, or by itself when there is none.
    await phone.context.routeWebSocket(
      (url) => hosts.has(url.host),
      (socket) => {
        unanswered.count++
        const answer = (messages: string[]) => {
          if (messages.length) unanswered.count--
          for (const m of messages) socket.send(m)
        }
        const quiet = setTimeout(() => void listen(socket.url()).then(answer), SAYS_HELLO_MS)
        let asked = false
        socket.onMessage((hello) => {
          if (asked) return
          asked = true
          clearTimeout(quiet)
          void listen(socket.url(), String(hello)).then(answer)
        })
      }
    )
    return unanswered
  }
}
