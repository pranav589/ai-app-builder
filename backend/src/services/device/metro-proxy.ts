// Forwards the phone's requests for the live preview's bundle and assets to the project's Metro
// (hot.ts), which only listens on localhost.

import http, { type IncomingMessage, type ServerResponse } from "node:http"
import zlib from "node:zlib"

import { DEVICE_ENTRY } from "./live-entry"

const ENTRY = DEVICE_ENTRY.replace(/\.js$/, "")

/**
 * Only what the phone needs: the entry bundle, its source map (readable stack traces) and assets.
 * The rest of what Metro and Expo's CLI serve (open-in-editor, debugger endpoints) acts on this
 * machine, so it stays unreachable.
 */
export function isPhoneMetroPath(target: string): boolean {
  const pathname = target.split("?")[0]
  return pathname === `${ENTRY}.bundle` || pathname === `${ENTRY}.map` || pathname === "assets" || pathname.startsWith("assets/")
}

/** Streams Metro's response for `target` (path and query, no leading slash) back to the phone. */
export function proxyToMetro(req: IncomingMessage, res: ServerResponse, port: number, target: string) {
  const upstream = http.request(
    {
      host: "127.0.0.1",
      port,
      path: `/${target}`,
      method: "GET",
      // Accept matters: the phone asks for multipart/mixed, and Metro then streams build progress
      // ahead of the bundle (the progress bar in Expo Go).
      headers: { accept: req.headers.accept ?? "*/*", host: `127.0.0.1:${port}` },
    },
    (up) => {
      const headers = { ...up.headers }
      const type = String(headers["content-type"] ?? "")
      // A development bundle is ~10 MB of text and compresses about 6x. Flushed per write so the
      // progress parts still arrive as Metro sends them.
      const gzip = /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? "")) && /javascript|multipart|json/.test(type)
      if (gzip) {
        delete headers["content-length"]
        headers["content-encoding"] = "gzip"
      }
      res.writeHead(up.statusCode ?? 502, headers)
      if (gzip) up.pipe(zlib.createGzip({ flush: zlib.constants.Z_SYNC_FLUSH })).pipe(res)
      else up.pipe(res)
    }
  )
  upstream.on("error", () => {
    if (!res.headersSent) res.writeHead(502).end("Metro isn't reachable.")
    else res.destroy()
  })
  res.on("close", () => upstream.destroy())
  upstream.end()
}
