import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { compileForPreview } from "@app/shared/app-project/project"
import { NET_PATH, NET_SOURCE } from "../kit-net"

const real = globalThis.fetch
const sent = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response("{}"))
const load = (os: string) => {
  const exports = {}
  new Function("require", "module", "exports", compileForPreview(NET_PATH, NET_SOURCE))(() => ({ Platform: { OS: os } }), { exports }, exports)
}
const name = (call = 0) => (sent.mock.calls[call][1]!.headers as Headers).get("User-Agent")

beforeEach(() => {
  sent.mockClear()
  globalThis.fetch = sent as unknown as typeof fetch
})
afterEach(() => void (globalThis.fetch = real))

it("names the app on Android, and keeps everything else about a request", async () => {
  load("android")
  await fetch("https://api.example.com/a")
  await fetch("https://api.example.com/b", { method: "POST", body: "x", headers: { Accept: "application/json" } })
  expect(name(0)).toBe("MobileApp/1.0")
  expect(name(1)).toBe("MobileApp/1.0")
  expect(sent.mock.calls[1][1]).toMatchObject({ method: "POST", body: "x" })
  expect((sent.mock.calls[1][1]!.headers as Headers).get("Accept")).toBe("application/json")
})

it("keeps a name and headers that were given, also on a Request", async () => {
  load("android")
  await fetch("https://api.example.com/a", { headers: { "User-Agent": "Mine/2" } })
  await fetch(new Request("https://api.example.com/b", { headers: { "X-Key": "1" } }))
  expect(name(0)).toBe("Mine/2")
  expect((sent.mock.calls[1][1]!.headers as Headers).get("X-Key")).toBe("1")
  expect(name(1)).toBe("MobileApp/1.0")
})

it("wraps once, however often it is loaded", () => {
  load("android")
  const wrapped = globalThis.fetch
  load("android")
  expect(globalThis.fetch).toBe(wrapped)
})

it.each(["ios", "web"])("changes nothing on %s, where one more header can stop a request", (os) => {
  load(os)
  expect(globalThis.fetch).toBe(sent)
})
