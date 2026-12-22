import http from "node:http"
import net, { type AddressInfo } from "node:net"
import { afterEach, describe, expect, it, vi } from "vitest"
import WebSocket, { WebSocketServer } from "ws"

const metroPort = vi.hoisted(() => vi.fn(async (_projectId: string, _host?: string) => 0))
const catchUp = vi.hoisted(() => vi.fn())
vi.mock("../device.service", () => ({ liveMetroPort: metroPort, catchUpMessage: catchUp }))

import { attachLiveSockets } from "../live-socket"
import { connectedPhone, notifyPhones } from "../phones"

const servers: { close: () => void }[] = []
afterEach(() => {
  servers.splice(0).forEach((s) => s.close())
  metroPort.mockReset()
})

async function listen() {
  const server = http.createServer()
  servers.push(server)
  attachLiveSockets(server)
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  return (server.address() as AddressInfo).port
}

/** Stands in for a project's Metro: records what reaches its /hot socket and can push to it. */
async function fakeMetro() {
  const wss = new WebSocketServer({ port: 0, host: "127.0.0.1" })
  servers.push(wss)
  await new Promise((r) => wss.once("listening", r))
  const received: string[] = []
  const connected = new Promise<WebSocket>((resolve) =>
    wss.on("connection", (ws, req) => {
      expect(req.url).toBe("/hot")
      ws.on("message", (m) => received.push(m.toString()))
      resolve(ws)
    })
  )
  return { port: (wss.address() as AddressInfo).port, received, connected }
}

const nextMessage = (ws: WebSocket) => new Promise<string>((r) => ws.once("message", (m) => r(m.toString())))
const until = async (check: () => boolean) => {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((r) => setTimeout(r, 10))
}

describe("live socket", () => {
  it("passes on a notification to the project's phones only", async () => {
    const port = await listen()
    const mine = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj1/live`)
    const other = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj2/live`)
    await Promise.all([mine, other].map((ws) => new Promise((r) => ws.once("open", r))))
    const otherGot = vi.fn()
    other.on("message", otherGot)

    const got = nextMessage(mine)
    notifyPhones("proj1", { type: "reload" })
    expect(JSON.parse(await got)).toEqual({ type: "reload" })
    expect(otherGot).not.toHaveBeenCalled()
    mine.close()
    other.close()
  })

  it("remembers what a phone says about itself while it stays connected, and drops nonsense", async () => {
    const port = await listen()
    const phone = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj3/live`)
    await new Promise((r) => phone.once("open", r))
    const info = { type: "device", platform: "android", width: 411.4, height: 914, insets: { top: 35.6, bottom: 24 }, fontScale: 1.15, osVersion: "14", model: "Pixel 8" }
    phone.send(JSON.stringify(info))
    await until(() => connectedPhone("proj3") !== null)
    expect(connectedPhone("proj3")).toEqual({ platform: "android", width: 411, height: 914, insets: { top: 36, bottom: 24 }, fontScale: 1.15, osVersion: "14", model: "Pixel 8" })
    phone.send(JSON.stringify({ ...info, platform: "windows" }))
    await until(() => connectedPhone("proj3") === null)
    expect(connectedPhone("proj3")).toBeNull()
    phone.close()
    await until(() => connectedPhone("proj3") === null)
  })

  it("tells a phone that says which build it has about a newer one, and asks nothing of an older app", async () => {
    catchUp.mockResolvedValue({ type: "build", id: "b2", live: false })
    const port = await listen()
    const old = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj1/live`)
    await new Promise((r) => old.once("open", r))
    const phone = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj1/live?dev=1&have=b1&again=1`)
    expect(JSON.parse(await nextMessage(phone))).toEqual({ type: "build", id: "b2", live: false })
    expect(catchUp.mock.calls).toEqual([["proj1", { have: "b1", dev: true, again: true }]])
    old.close()
    phone.close()
  })

  it("closes a socket whose request target can't be parsed, and keeps serving others", async () => {
    const port = await listen()
    const raw = net.connect(port, "127.0.0.1")
    const closed = new Promise<void>((resolve) => raw.once("close", () => resolve()))
    raw.write("GET //[ HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n")
    await closed

    const ws = new WebSocket(`ws://127.0.0.1:${port}/api/device/proj2/live`)
    await new Promise((r) => ws.once("open", r))
    ws.close()
  })

  it("refuses any other path", async () => {
    const port = await listen()
    const ws = new WebSocket(`ws://127.0.0.1:${port}/somewhere/else`)
    await expect(new Promise((_, reject) => ws.once("error", reject))).rejects.toBeDefined()
  })

  it("joins a phone's /hot socket to the Metro of the project its bundle came from", async () => {
    const metro = await fakeMetro()
    metroPort.mockResolvedValue(metro.port)
    const port = await listen()
    const phone = new WebSocket(`ws://127.0.0.1:${port}/hot`)
    await new Promise((r) => phone.once("open", r))

    phone.send(JSON.stringify({ type: "register-entrypoints", entryPoints: [`http://192.168.1.5:${port}/api/device/proj1/metro/device-entry.bundle?platform=android&dev=true`] }))
    phone.send(JSON.stringify({ type: "log", level: "info", data: ["hi"] }))
    const upstream = await metro.connected
    await until(() => metro.received.length === 2)

    expect(metroPort).toHaveBeenCalledWith("proj1", `127.0.0.1:${port}`)
    expect(JSON.parse(metro.received[0])).toEqual({ type: "register-entrypoints", entryPoints: [`http://127.0.0.1:${metro.port}/device-entry.bundle?platform=android&dev=true`] })
    expect(JSON.parse(metro.received[1])).toEqual({ type: "log", level: "info", data: ["hi"] })

    const update = nextMessage(phone)
    upstream.send(JSON.stringify({ type: "update", body: { modified: [] } }))
    expect(JSON.parse(await update)).toEqual({ type: "update", body: { modified: [] } })
    phone.close()
  })

  it("closes a phone's /hot socket when its project's Metro can't start", async () => {
    metroPort.mockRejectedValue(new Error("Project not found."))
    const port = await listen()
    const phone = new WebSocket(`ws://127.0.0.1:${port}/hot`)
    await new Promise((r) => phone.once("open", r))
    const closed = new Promise<number>((r) => phone.once("close", (code) => r(code)))
    phone.send(JSON.stringify({ type: "register-entrypoints", entryPoints: [`http://h/api/device/nope/metro/device-entry.bundle`] }))
    expect(await closed).toBe(1011)
  })
})
