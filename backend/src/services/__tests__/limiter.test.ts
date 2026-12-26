import { afterEach, describe, expect, it, vi } from "vitest"
import { createLimiter, limitFetch } from "../limiter"

const gate = () => {
  let open!: () => void
  const promise = new Promise<void>((resolve) => (open = resolve))
  return { promise, open }
}

describe("createLimiter", () => {
  it("never runs more than max tasks at once", async () => {
    const limited = createLimiter(2)
    let running = 0
    let peak = 0
    const gates = Array.from({ length: 5 }, gate)
    const tasks = gates.map((g) =>
      limited(async () => {
        running++
        peak = Math.max(peak, running)
        await g.promise
        running--
      }),
    )
    await new Promise((r) => setTimeout(r, 0))
    expect(running).toBe(2)
    for (const g of gates) {
      g.open()
      await new Promise((r) => setTimeout(r, 0))
    }
    await Promise.all(tasks)
    expect(peak).toBe(2)
  })

  it("keeps the reserved slots for foreground work, and lets waiting foreground work go first", async () => {
    const limited = createLimiter(3, 1)
    const started: string[] = []
    const hold = gate()
    const task = (name: string, background: boolean) =>
      limited(async () => {
        started.push(name)
        await hold.promise
      }, background)
    const all = [task("b1", true), task("b2", true), task("b3", true), task("b4", true)]
    await new Promise((r) => setTimeout(r, 0))
    // Two background tasks at most: the third slot is kept for foreground work.
    expect(started).toEqual(["b1", "b2"])
    expect(limited.load()).toEqual({ running: 2, waiting: 2, background: 2 })
    all.push(task("f1", false))
    await new Promise((r) => setTimeout(r, 0))
    expect(started).toEqual(["b1", "b2", "f1"])
    hold.open()
    await Promise.all(all)
    expect(started).toEqual(["b1", "b2", "f1", "b3", "b4"])
  })

  it("serves a waiting foreground task before background tasks that asked earlier", async () => {
    const limited = createLimiter(1)
    const order: string[] = []
    const first = gate()
    const all = [
      limited(async () => {
        await first.promise
        order.push("running")
      }, true),
      limited(async () => void order.push("background"), true),
      limited(async () => void order.push("foreground")),
    ]
    first.open()
    await Promise.all(all)
    expect(order).toEqual(["running", "foreground", "background"])
  })

  it("starts waiting tasks in the order they asked", async () => {
    const limited = createLimiter(1)
    const order: number[] = []
    const first = gate()
    const all = [
      limited(async () => {
        await first.promise
        order.push(1)
      }),
      limited(async () => void order.push(2)),
      limited(async () => void order.push(3)),
    ]
    first.open()
    await Promise.all(all)
    expect(order).toEqual([1, 2, 3])
  })

  it("frees the slot when a task fails", async () => {
    const limited = createLimiter(1)
    await expect(limited(async () => Promise.reject(new Error("boom")))).rejects.toThrow("boom")
    await expect(limited(async () => "next")).resolves.toBe("next")
  })
  it("reports how many tasks run and how many wait", async () => {
    const limited = createLimiter(1)
    expect(limited.load()).toEqual({ running: 0, waiting: 0, background: 0 })
    const first = gate()
    const all = [limited(() => first.promise), limited(async () => {}), limited(async () => {})]
    expect(limited.load()).toEqual({ running: 1, waiting: 2, background: 0 })
    first.open()
    await Promise.all(all)
    expect(limited.load()).toEqual({ running: 0, waiting: 0, background: 0 })
  })
})

describe("limitFetch", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0))
  /** A response whose body streams chunks pushed from the test. */
  const streaming = () => {
    let push!: (text: string | null) => void
    const body = new ReadableStream<Uint8Array>({
      start(c) {
        push = (text) => (text === null ? c.close() : c.enqueue(new TextEncoder().encode(text)))
      },
    })
    return { response: new Response(body), push: (t: string | null) => push(t) }
  }

  afterEach(() => vi.useRealTimers())

  it("holds the slot while a reply streams, and frees it when the body ends", async () => {
    const limit = createLimiter(1)
    const streams = [streaming(), streaming()]
    let n = 0
    const call = limitFetch(limit, async () => streams[n++].response)
    const res = await call("https://gateway/chat")
    expect(limit.load()).toEqual({ running: 1, waiting: 0, background: 0 })

    const second = call("https://gateway/chat")
    await tick()
    expect(limit.load()).toEqual({ running: 1, waiting: 1, background: 0 })

    streams[0].push("hel")
    streams[0].push("lo")
    streams[0].push(null)
    expect(await res.text()).toBe("hello")
    await tick()
    // The first reply is done, so the waiting call has the slot now.
    expect(limit.load()).toEqual({ running: 1, waiting: 0, background: 0 })
    streams[1].push(null)
    expect(await (await second).text()).toBe("")
    await tick()
    expect(limit.load()).toEqual({ running: 0, waiting: 0, background: 0 })
  })

  it("frees the slot when the reader cancels or the request fails", async () => {
    const limit = createLimiter(1)
    const stream = streaming()
    const res = await limitFetch(limit, async () => stream.response)("https://gateway/chat")
    await res.body!.cancel()
    await tick()
    expect(limit.load()).toEqual({ running: 0, waiting: 0, background: 0 })

    await expect(limitFetch(limit, async () => Promise.reject(new Error("ECONNRESET")))("https://gateway/chat")).rejects.toThrow("ECONNRESET")
    expect(limit.load()).toEqual({ running: 0, waiting: 0, background: 0 })
  })

  it("keeps status and headers, and gives the slot back from a body nobody reads", async () => {
    vi.useFakeTimers()
    const limit = createLimiter(1)
    const res = await limitFetch(limit, async () => new Response("{}", { status: 429, headers: { "retry-after": "2" } }))("https://gateway/chat")
    expect(res.status).toBe(429)
    expect(res.headers.get("retry-after")).toBe("2")
    expect(limit.load().running).toBe(1)
    await vi.advanceTimersByTimeAsync(180_000)
    expect(limit.load()).toEqual({ running: 0, waiting: 0, background: 0 })
  })
})
