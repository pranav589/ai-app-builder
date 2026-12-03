import { describe, expect, it } from "vitest"
import { withUserLock } from "../user-lock"

const tick = () => new Promise((r) => setTimeout(r, 5))

describe("withUserLock", () => {
  // The credit race: each start checks the balance and in-flight runs, then registers its run. Without the lock every
  // overlapping start sees nothing in flight.
  it("lets only one overlapping start per user see no run in flight", async () => {
    let inFlight = 0
    const startedWith: number[] = []
    const start = (user: string) =>
      withUserLock(user, async () => {
        startedWith.push(inFlight) // what the credit check would see
        await tick() // the gap between the check and registering the run
        inFlight++
      })
    await Promise.all(Array.from({ length: 5 }, () => start("u1")))
    expect(startedWith).toEqual([0, 1, 2, 3, 4])
  })

  it("does not make different users wait for each other", async () => {
    const order: string[] = []
    const slow = withUserLock("a", async () => {
      await new Promise((r) => setTimeout(r, 30))
      order.push("a")
    })
    await withUserLock("b", async () => void order.push("b"))
    await slow
    expect(order).toEqual(["b", "a"])
  })

  it("keeps going after a start fails, and hands back its error", async () => {
    const failed = withUserLock("u2", async () => {
      throw new Error("boom")
    })
    const next = withUserLock("u2", async () => "ok")
    await expect(failed).rejects.toThrow("boom")
    await expect(next).resolves.toBe("ok")
  })
})
