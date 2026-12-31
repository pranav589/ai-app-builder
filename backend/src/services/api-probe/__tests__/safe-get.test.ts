import { EventEmitter } from "node:events"
import { beforeEach, expect, it, vi } from "vitest"

import { safeGet } from "../safe-get"

const { lookup, request } = vi.hoisted(() => ({ lookup: vi.fn(), request: vi.fn() }))
vi.mock("node:dns/promises", () => ({ default: { lookup } }))
vi.mock("node:https", () => ({ default: { request } }))

const URL = "https://api.example.com/kp"

/** Hosts in `down` refuse the connection; the others answer. */
const serve = (down: string[]) =>
  request.mockImplementation((options: { host: string }, onResponse: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: vi.fn() })
    queueMicrotask(() => {
      if (down.includes(options.host)) return void req.emit("error", new Error("ECONNREFUSED"))
      const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: { "content-type": "application/json" } })
      onResponse(res)
      res.emit("data", Buffer.from("[1]"))
      res.emit("end")
    })
    return req
  })
const hosts = () => request.mock.calls.map(([o]) => o.host)

beforeEach(() => {
  request.mockReset()
  lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "8.8.4.4", family: 4 }])
})

it("tries the host's next address when the first doesn't answer", async () => {
  serve(["8.8.8.8"])
  expect(await safeGet(URL)).toMatchObject({ status: 200, body: "[1]" })
  expect(hosts()).toEqual(["8.8.8.8", "8.8.4.4"])
})

it("gives up after the second try", async () => {
  serve(["8.8.8.8", "8.8.4.4"])
  await expect(safeGet(URL)).rejects.toThrow("Couldn't reach that address.")
  expect(request).toHaveBeenCalledTimes(2)
})

it("makes no request at all when any address is private", async () => {
  serve([])
  lookup.mockResolvedValue([{ address: "8.8.8.8", family: 4 }, { address: "10.0.0.1", family: 4 }])
  await expect(safeGet(URL)).rejects.toThrow("Only public internet addresses")
  expect(request).not.toHaveBeenCalled()
})
