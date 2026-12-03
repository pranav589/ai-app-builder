import type { Server } from "node:http"
import { WebSocketServer } from "ws"

import { getHot, subscribe } from "./hot"
import { primeHotBundle } from "./device.service"
import { logTiming } from "@/lib/timing"

const PATH = /^\/api\/device\/([^/]+)\/live$/

/**
 * Public like the manifest route (Expo Go can't send a login), and gives away no more:
 * a message carries only the hash of a bundle the manifest would serve anyway.
 */
export function attachLiveSockets(server: Server) {
  const wss = new WebSocketServer({ noServer: true })
  server.on("upgrade", (req, socket, head) => {
    // The request target is the client's: a malformed one (e.g. "//[") makes URL throw, and nothing catches an
    // exception thrown from this listener.
    let url: URL
    try {
      url = new URL(req.url ?? "", "http://localhost")
    } catch {
      return socket.destroy()
    }
    const projectId = PATH.exec(url.pathname)?.[1]
    if (!projectId) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      const unsubscribe = subscribe(projectId, (message) => ws.send(JSON.stringify(message)))
      logTiming(projectId, "device-socket open", 0, `hash=${(url.searchParams.get("hash") ?? "").slice(0, 8)}`)
      ws.on("close", () => {
        unsubscribe()
        logTiming(projectId, "device-socket close", 0)
      })
      ws.on("error", () => ws.close())
      // A phone that missed an update (backgrounded, Wi-Fi blip) learns about it on reconnect.
      const hot = getHot(projectId)
      if (hot && hot.hash !== url.searchParams.get("hash")) ws.send(JSON.stringify({ type: "update", hash: hot.hash }))
      // Someone is following this project now: start its Metro so the first edit isn't what pays for starting it.
      void primeHotBundle(projectId)
    })
  })
}
