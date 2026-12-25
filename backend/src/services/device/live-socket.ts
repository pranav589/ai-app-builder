import type { Server } from "node:http"
import { WebSocketServer } from "ws"

import { parsePhoneInfo, subscribe, type Phone, type PhoneMessage } from "./phones"
import { catchUpPhone } from "./device.service"
import { logTiming } from "@/lib/timing"
import { RUNTIME_PLATFORMS } from "./runtime/build"

const LIVE_PATH = /^\/api\/device\/([^/]+)\/live$/

/**
 * The runtime phone's socket (`/api/device/<id>/live`, runtime/entry.ts): it says which revision of the project's code
 * it has, and gets the changes from there. Public like the manifest route (Expo Go can't send a login): it only carries
 * what the modules route already serves.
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
    const projectId = LIVE_PATH.exec(url.pathname)?.[1]
    const platform = RUNTIME_PLATFORMS.find((p) => p === url.searchParams.get("runtime"))
    if (!projectId || !platform) return socket.destroy()
    wss.handleUpgrade(req, socket, head, (ws) => {
      const send = (message: PhoneMessage) => ws.send(JSON.stringify(message))
      const phone: Phone = { send, platform }
      const unsubscribe = subscribe(projectId, phone)
      ws.on("message", (data) => {
        let msg: { type?: unknown; rev?: unknown } | null
        try {
          msg = JSON.parse(String(data))
        } catch {
          return
        }
        if (msg?.type === "device") phone.info = parsePhoneInfo(msg) ?? undefined
        if (msg?.type === "have" && typeof msg.rev === "string") {
          phone.rev = msg.rev
          catchUpPhone(projectId, phone).catch((e) => console.error("catching a phone up failed", projectId, e))
        }
      })
      logTiming(projectId, "device-socket open", 0)
      ws.on("close", () => {
        unsubscribe()
        logTiming(projectId, "device-socket close", 0)
      })
      ws.on("error", () => ws.close())
    })
  })
}
