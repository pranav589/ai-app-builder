import type { Server } from "node:http"
import { WebSocketServer } from "ws"

import { subscribe } from "./hot"
import { proxyHmr } from "./hmr-proxy"
import { liveMetroPort } from "./device.service"
import { logTiming } from "@/lib/timing"

const LIVE_PATH = /^\/api\/device\/([^/]+)\/live$/

/**
 * The phone's two sockets: the device entry's own (`/api/device/<id>/live`, live-entry.ts) and
 * React Native's Fast Refresh socket, which is always `/hot` at the origin root (hmr-proxy.ts).
 * Public like the manifest route (Expo Go can't send a login): both only carry what the
 * manifest and bundle routes already serve.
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
    if (url.pathname === "/hot") {
      return wss.handleUpgrade(req, socket, head, (ws) => proxyHmr(ws, (projectId) => liveMetroPort(projectId, req.headers.host)))
    }
    const projectId = LIVE_PATH.exec(url.pathname)?.[1]
    if (!projectId) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      const unsubscribe = subscribe(projectId, (message) => ws.send(JSON.stringify(message)))
      logTiming(projectId, "device-socket open", 0)
      ws.on("close", () => {
        unsubscribe()
        logTiming(projectId, "device-socket close", 0)
      })
      ws.on("error", () => ws.close())
    })
  })
}
