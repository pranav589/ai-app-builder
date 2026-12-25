import http from "node:http"
import net, { type AddressInfo } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import WebSocket from "ws"

const catchUp = vi.hoisted(() => vi.fn(async (_projectId: string, _phone: Phone) => {}))
vi.mock("../device.service", () => ({ catchUpPhone: catchUp }))

import { attachLiveSockets } from "../live-socket"
import { connectedPhone, loadedPhones, type Phone } from "../phones"

const servers: { close: () => void }[] = []
afterEach(() => {
  servers.splice(0).forEach((s) => s.close())
  catchUp.mockClear()
})

async function listen() {
  const server = http.createServer()
  servers.push(server)
  attachLiveSockets(server)
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return (server.address() as AddressInfo).port
}

async function open(url: string) {
  const ws = new WebSocket(url)
  await new Promise((r) => ws.once("open", r))
  return ws
}

const nextMessage = (ws: WebSocket) => new Promise<string>((r) => ws.once("message", (m) => r(m.toString())))
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10))
}

describe("live socket", () => {
  it("catches up a phone that says which revision it has, and counts it as loaded from then on", async () => {
    const port = await listen()
    const phone = await open(`ws://127.0.0.1:${port}/api/device/proj1/live?runtime=android`)
    expect(loadedPhones("proj1")).toEqual([])
    phone.send(JSON.stringify({ type: "have", rev: "r1" }))
    await until(() => catchUp.mock.calls.length > 0)
    const [projectId, entry] = catchUp.mock.calls[0]
    expect(projectId).toBe("proj1")
    expect(entry).toMatchObject({ platform: "android", rev: "r1" })
    expect(loadedPhones("proj1")).toHaveLength(1)
    expect(loadedPhones("proj2")).toEqual([])

    const got = nextMessage(phone)
    entry.send({ type: "reload" })
    expect(JSON.parse(await got)).toEqual({ type: "reload" })
    phone.close()
    await until(() => loadedPhones("proj1").length === 0)
  })

  it("remembers what a phone says about itself while it stays connected, and drops nonsense", async () => {
    const port = await listen()
    const phone = await open(`ws://127.0.0.1:${port}/api/device/proj3/live?runtime=android`)
    const info = { type: "device", platform: "android", width: 411.4, height: 914, insets: { top: 35.6, bottom: 24 }, fontScale: 1.15, osVersion: "14", model: "Pixel 8" }
    phone.send(JSON.stringify(info))
    await until(() => connectedPhone("proj3") !== null)
    expect(connectedPhone("proj3")).toEqual({ platform: "android", width: 411, height: 914, insets: { top: 36, bottom: 24 }, fontScale: 1.15, osVersion: "14", model: "Pixel 8" })
    phone.send(JSON.stringify({ ...info, platform: "windows" }))
    await until(() => connectedPhone("proj3") === null)
    expect(connectedPhone("proj3")).toBeNull()
    phone.close()
  })

  it("closes a socket whose request target can't be parsed, and keeps serving others", async () => {
    const port = await listen()
    const raw = net.connect(port, "127.0.0.1")
    const closed = new Promise<void>((resolve) => raw.once("close", () => resolve()))
    raw.write("GET //[ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
    await closed
    ;(await open(`ws://127.0.0.1:${port}/api/device/proj2/live?runtime=ios`)).close()
  })

  it("refuses any other path, and a phone that doesn't say which platform's code it runs", async () => {
    const port = await listen()
    for (const url of [`ws://127.0.0.1:${port}/somewhere/else`, `ws://127.0.0.1:${port}/api/device/proj1/live`, `ws://127.0.0.1:${port}/hot`]) {
      const ws = new WebSocket(url)
      await expect(new Promise((_, reject) => ws.once("error", reject))).rejects.toBeDefined()
    }
  })
})
