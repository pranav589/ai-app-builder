import { EventEmitter } from "node:events"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

import { safeFeed } from "../safe-feed"

const { lookup, sockets } = vi.hoisted(() => ({ lookup: vi.fn(), sockets: [] as { url: URL; options: { lookup: (h: string, o: object, done: (...a: unknown[]) => void) => void }; act: EventEmitter; send: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[] }))
vi.mock("node:dns/promises", () => ({ default: { lookup } }))
vi.mock("ws", async () => {
  const { EventEmitter } = await import("node:events")
  return {
    default: class extends EventEmitter {
      send = vi.fn()
      terminate = vi.fn()
      constructor(url: URL, options: never) {
        super()
        sockets.push({ url, options, act: this, send: this.send, terminate: this.terminate })
      }
    },
  }
})

const URL_ = "wss://feed.example.com/btc"
const text = (s: string) => [Buffer.from(s), false] as const
const opened = async (n = 1) => {
  await vi.waitFor(() => expect(sockets).toHaveLength(n))
  return sockets[n - 1]
}

beforeEach(() => {
  sockets.length = 0
  lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "8.8.4.4", family: 4 }])
})
afterEach(() => vi.useRealTimers())

it("takes the first messages, says hello, and hangs up", async () => {
  const heard = safeFeed(URL_, "subscribe")
  const socket = await opened()
  socket.act.emit("open")
  expect(socket.send).toHaveBeenCalledWith("subscribe")
  for (const m of ["1", "2", "3", "4"]) socket.act.emit("message", ...text(m))
  expect((await heard).slice(0, 3)).toEqual(["1", "2", "3"])
  expect(socket.terminate).toHaveBeenCalled()
})

it("connects to the address that was checked, and to no private one", async () => {
  const heard = safeFeed(URL_)
  const socket = await opened()
  const done = vi.fn()
  socket.options.lookup("feed.example.com", {}, done)
  expect(done).toHaveBeenCalledWith(null, "8.8.8.8", 4)
  socket.act.emit("open")
  socket.act.emit("message", ...text("1"))
  socket.act.emit("close")
  expect(await heard).toEqual(["1"])

  lookup.mockResolvedValue([{ address: "10.0.0.1", family: 4 }])
  await expect(safeFeed(URL_)).rejects.toThrow("Only public internet addresses")
  expect(sockets).toHaveLength(1)
})

it.each(["ws://feed.example.com/btc", "https://feed.example.com/btc", "wss://me:pw@feed.example.com/btc", "nonsense"])("refuses %s without connecting", async (url) => {
  await expect(safeFeed(url)).rejects.toThrow()
  expect(sockets).toHaveLength(0)
})

it("tries the host's next address, once", async () => {
  const heard = expect(safeFeed(URL_)).rejects.toThrow("Couldn't reach that address.")
  ;(await opened()).act.emit("error", new Error("ECONNREFUSED"))
  const second = await opened(2)
  const done = vi.fn()
  second.options.lookup("feed.example.com", { all: true }, done)
  expect(done).toHaveBeenCalledWith(null, [{ address: "8.8.4.4", family: 4 }])
  second.act.emit("error", new Error("ECONNREFUSED"))
  await heard
  expect(sockets).toHaveLength(2)
})

it.each([
  ["a refusal that wants a key", (s: EventEmitter) => s.emit("unexpected-response", {}, { statusCode: 401 }), "without a key"],
  ["another refusal", (s: EventEmitter) => s.emit("unexpected-response", {}, { statusCode: 404 }), "status 404"],
  ["binary data", (s: EventEmitter) => s.emit("message", Buffer.from([1]), true), "binary"],
  ["a close with nothing said", (s: EventEmitter) => s.emit("close"), "without sending"],
])("reports %s", async (_name, act, words) => {
  const heard = expect(safeFeed(URL_)).rejects.toThrow(words)
  act((await opened()).act)
  await heard
  expect(sockets).toHaveLength(1)
})

it("answers with nothing when it opened and stayed quiet", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  const heard = safeFeed(URL_)
  await vi.advanceTimersByTimeAsync(0)
  sockets[0].act.emit("open")
  await vi.advanceTimersByTimeAsync(8000)
  expect(await heard).toEqual([])
})
