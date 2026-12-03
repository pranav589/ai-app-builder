// Fast Refresh for the live preview: joins a phone's HMR socket to its project's Metro.
//
// React Native always opens HMR at the bundle origin's root (`/hot`), so the socket itself says
// nothing about the project. Its first message does: `register-entrypoints` carries the full
// bundle URL the phone loaded (.../api/device/<projectId>/metro/...), which is how the project is
// found, and which is rewritten to the localhost URL Metro knows the bundle by.

import WebSocket from "ws"

import { trackPhone } from "./hot"

const ENTRY_URL = /^https?:\/\/[^/]+\/api\/device\/([^/?#]+)\/metro\/(.*)$/

/** The project a client message's entry points belong to, or null when it doesn't name one. */
export function projectOfHmrMessage(text: string): string | null {
  try {
    const msg = JSON.parse(text)
    if (msg?.type !== "register-entrypoints" || !Array.isArray(msg.entryPoints)) return null
    for (const entry of msg.entryPoints) {
      const id = typeof entry === "string" ? ENTRY_URL.exec(entry)?.[1] : undefined
      if (id) return decodeURIComponent(id)
    }
  } catch {
    // Not JSON: nothing to route by.
  }
  return null
}

/** Points the message's entry points at Metro on `port`, dropping any that belong to another project. */
export function rewriteHmrMessage(text: string, projectId: string, port: number): string {
  let msg: { type?: unknown; entryPoints?: unknown }
  try {
    msg = JSON.parse(text)
  } catch {
    return text
  }
  if (msg?.type !== "register-entrypoints" || !Array.isArray(msg.entryPoints)) return text
  const entryPoints = msg.entryPoints.flatMap((entry) => {
    const m = typeof entry === "string" ? ENTRY_URL.exec(entry) : null
    return m && decodeURIComponent(m[1]) === projectId ? [`http://127.0.0.1:${port}/${m[2]}`] : []
  })
  return JSON.stringify({ ...msg, entryPoints })
}

const PING_MS = 30_000

/** `metroPort` starts (or finds) the project's Metro; a failure closes the phone's socket. */
export function proxyHmr(phone: WebSocket, metroPort: (projectId: string) => Promise<number>) {
  const pending: string[] = []
  let projectId: string | null = null
  let port = 0
  let upstream: WebSocket | null = null
  let closed = false

  // Proxies and load balancers drop a socket that's silent for a while; Fast Refresh sends nothing between edits.
  const ping = setInterval(() => phone.ping(), PING_MS)
  phone.on("close", () => {
    closed = true
    clearInterval(ping)
    upstream?.close()
  })
  phone.on("error", () => phone.close())

  phone.on("message", (data) => {
    const text = data.toString()
    if (upstream?.readyState === WebSocket.OPEN) return upstream.send(rewriteHmrMessage(text, projectId!, port))
    pending.push(text)
    if (projectId) return
    projectId = projectOfHmrMessage(text)
    if (projectId) void connect(projectId)
  })

  async function connect(id: string) {
    try {
      port = await metroPort(id)
    } catch {
      phone.close(1011, "The live preview isn't available.")
      return
    }
    if (closed) return
    const release = trackPhone(id)
    const metro = new WebSocket(`ws://127.0.0.1:${port}/hot`)
    upstream = metro
    metro.on("open", () => {
      for (const text of pending.splice(0)) metro.send(rewriteHmrMessage(text, id, port))
    })
    metro.on("message", (data, isBinary) => phone.send(data, { binary: isBinary }))
    metro.on("close", () => {
      release()
      phone.close()
    })
    // ws always follows an error with "close", which tears both ends down.
    metro.on("error", () => {})
  }
}
