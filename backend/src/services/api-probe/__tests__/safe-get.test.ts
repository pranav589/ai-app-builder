import { EventEmitter } from "node:events"
import { beforeEach, expect, it, vi } from "vitest"

import { eventData, safeGet } from "../safe-get"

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

it("stops listening to a stream of events after a few, and answers with them", async () => {
  request.mockImplementation((_options: unknown, onResponse: (res: EventEmitter) => void) => {
    const req = Object.assign(new EventEmitter(), { destroy: vi.fn(), end: vi.fn() })
    queueMicrotask(() => {
      const res = Object.assign(new EventEmitter(), { statusCode: 200, headers: { "content-type": "text/event-stream; charset=utf-8" } })
      onResponse(res)
      for (const chunk of [":ok\n\n", "event: message\nid: 1\ndata: {\"n\":", "1}\n\ndata: a\ndata: b\n\n", "data: 3\n\ndata: 4"]) res.emit("data", Buffer.from(chunk))
    })
    return req
  })
  const answer = await safeGet(URL)
  expect(eventData(answer.body)).toEqual(['{"n":1}', "a\nb", "3"])
  expect(request.mock.results[0].value.destroy).toHaveBeenCalled()
})
