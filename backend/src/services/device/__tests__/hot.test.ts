import { EventEmitter } from "node:events"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const headroom = vi.hoisted(() => ({ ok: true }))
vi.mock("node:child_process", () => ({ spawn: vi.fn(() => Object.assign(new EventEmitter(), { exitCode: null })) }))
vi.mock("../kill-tree", () => ({ killTree: vi.fn() }))
vi.mock("../memory", () => ({ hasHeadroom: () => headroom.ok }))

type Hot = typeof import("../hot")
let hot: Hot

// Every test gets a fresh module: the running Metros are module state.
beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv("DEVICE_MAX_BUNDLERS", "2")
  vi.stubGlobal("fetch", vi.fn(async () => new Response("packager-status:running")))
  headroom.ok = true
  // Only the clock: "used recently" is measured with Date.now, and the rest (sockets, Metro's readiness poll) stays real.
  vi.useFakeTimers({ toFake: ["Date"] })
  hot = await import("../hot")
})

afterEach(() => vi.useRealTimers())

/** Past the window in which a just-used Metro is still treated as busy. */
const later = () => vi.advanceTimersByTime(3 * 60_000)

const start = (id: string) => hot.ensureMetro(id, `/tmp/${id}`, "http://host")

describe("ensureMetro", () => {
  it("at the cap, stops a Metro no phone follows, even over an older one a phone does", async () => {
    await start("a")
    await start("b")
    hot.trackPhone("a")
    later()
    await start("c")
    expect([hot.isLive("a"), hot.isLive("b"), hot.isLive("c")]).toEqual([true, false, true])
  })

  it("when every Metro has a phone on it, refuses rather than ending someone's preview", async () => {
    await start("a")
    await start("b")
    hot.trackPhone("a")
    hot.trackPhone("b")
    later()
    expect(() => start("c")).toThrow(hot.LivePreviewBusyError)
    expect([hot.isLive("a"), hot.isLive("b"), hot.isLive("c")]).toEqual([true, true, false])
  })

  it("with too little free memory, makes room from an unfollowed Metro first, and refuses when there is none", async () => {
    await start("a")
    headroom.ok = false
    later()
    await start("b") // under the cap, but memory is short: a (unfollowed, idle) makes way
    expect([hot.isLive("a"), hot.isLive("b")]).toEqual([false, true])
    hot.trackPhone("b")
    expect(() => start("c")).toThrow(hot.LivePreviewBusyError)
  })

  it("never stops a Metro that was just started, even with no phone on it yet (it may be warming the bundle a phone is about to fetch)", async () => {
    await start("a")
    await start("b")
    expect(() => start("c")).toThrow(hot.LivePreviewBusyError)
    expect([hot.isLive("a"), hot.isLive("b")]).toEqual([true, true])
    later()
    await start("c") // now a, the least recently used, is idle and makes way
    expect([hot.isLive("a"), hot.isLive("b"), hot.isLive("c")]).toEqual([false, true, true])
  })

  it("reuses a project's running Metro without counting against the cap", async () => {
    await start("a")
    await start("b")
    hot.trackPhone("a")
    hot.trackPhone("b")
    await expect(start("a")).resolves.toBeGreaterThan(0)
    expect(hot.liveBundlerCount()).toBe(2)
  })
})

describe("warm", () => {
  it("is false until marked, and gone once the Metro is stopped", async () => {
    await start("a")
    expect(hot.isWarm("a")).toBe(false)
    hot.markWarm("a")
    expect(hot.isWarm("a")).toBe(true)
    await start("b")
    later()
    await start("c") // at the cap: a, the least recently used, makes way
    expect(hot.isWarm("a")).toBe(false)
  })
})
