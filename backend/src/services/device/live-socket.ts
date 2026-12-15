import type { Server } from "node:http"
import { WebSocketServer } from "ws"

import { parsePhoneInfo, subscribe, type PhoneMessage } from "./phones"
import { proxyHmr } from "./hmr-proxy"
import { catchUpMessage, liveMetroPort } from "./device.service"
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
      const dev = url.searchParams.has("dev")
      const send = (message: PhoneMessage) => ws.send(JSON.stringify(message))
      const phone: Parameters<typeof subscribe>[1] = { send, devHost: dev ? req.headers.host : undefined }
      const unsubscribe = subscribe(projectId, phone)
      ws.on("message", (data) => {
        try {
          const msg = JSON.parse(String(data))
          if (msg?.type === "device") phone.info = parsePhoneInfo(msg) ?? undefined
        } catch {}
      })
      // Absent from apps built before this check existed, which would announce every answer as an update.
      const have = url.searchParams.get("have")
      if (have !== null) {
        catchUpMessage(projectId, { have, dev, again: url.searchParams.has("again") })
          .then((message) => message && ws.readyState === ws.OPEN && send(message))
          .catch((e) => console.error("checking for a newer device build failed", projectId, e))
      }
      logTiming(projectId, "device-socket open", 0)
      ws.on("close", () => {
        unsubscribe()
        logTiming(projectId, "device-socket close", 0)
      })
      ws.on("error", () => ws.close())
    })
  })
}
