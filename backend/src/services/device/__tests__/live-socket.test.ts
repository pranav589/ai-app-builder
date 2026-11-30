import http from "node:http"
import type { AddressInfo } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import WebSocket from "ws"

const prime = vi.hoisted(() => vi.fn(async () => {}))
vi.mock("../device.service", () => ({ primeHotBundle: prime }))

import { attachLiveSockets } from "../live-socket"

let server: http.Server | undefined
afterEach(() => {
  server?.close()
  server = undefined
  prime.mockClear()
})

async function listen() {
  server = http.createServer()
  attachLiveSockets(server)
  await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r))
  return (server.address() as AddressInfo).port
}

describe("live socket", () => {
  it("accepts a phone on the project's live path and starts that project's bundler", async () => {
    const port = await listen()
    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj1/live?hash=abc`)
    await new Promise((r) => ws.once("open", r))
    expect(prime).toHaveBeenCalledWith("proj1")
    ws.close()
  })

  it("refuses any other path", async () => {
    const port = await listen()
    const ws = new WebSocket(`ws://127.0.0.1:${port}/somewhere/else`)
    await expect(new Promise((_, reject) => ws.once("error", reject))).rejects.toBeDefined()
  })
})
