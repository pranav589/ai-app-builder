import { describe, expect, it } from "vitest"
import { createLimiter } from "../limiter"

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
    expect(limited.load()).toEqual({ running: 0, waiting: 0 })
    const first = gate()
    const all = [limited(() => first.promise), limited(async () => {}), limited(async () => {})]
    expect(limited.load()).toEqual({ running: 1, waiting: 2 })
    first.open()
    await Promise.all(all)
    expect(limited.load()).toEqual({ running: 0, waiting: 0 })
  })
})
