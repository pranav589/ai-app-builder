import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const page = vi.hoisted(() => ({ open: true }))
vi.mock("../../http/project-events", () => ({ isProjectOpen: () => page.open }))

import { subscribe } from "../phones"
import { joinQueue, leaveQueue, nextInLine, queuePosition } from "../queue"

beforeEach(() => void vi.useFakeTimers({ toFake: ["Date"] }))
afterEach(() => {
  for (const id of ["a", "b", "c"]) leaveQueue(id)
  vi.useRealTimers()
})

const join = (projectId: string) => joinQueue({ projectId, platform: "android" })

describe("the live preview queue", () => {
  it("is first come first served, and asking again keeps the place", () => {
    join("a")
    join("b")
    join("a")
    expect([queuePosition("a"), queuePosition("b"), queuePosition("c")]).toEqual([1, 2, null])
    leaveQueue("a")
    expect(nextInLine()?.projectId).toBe("b")
  })

  it("drops a project whose dialog went away, and keeps one that still asks", () => {
    join("a")
    join("b")
    vi.advanceTimersByTime(60_000)
    join("b")
    vi.advanceTimersByTime(60_000)
    expect([queuePosition("a"), queuePosition("b")]).toEqual([null, 1])
  })

  it("keeps a project while a phone on its live preview is connected, but not for one on a production build", () => {
    const leave = [subscribe("a", { send: () => {}, devHost: "h" }), subscribe("b", { send: () => {} })]
    join("a")
    join("b")
    vi.advanceTimersByTime(10 * 60_000)
    expect([queuePosition("a"), queuePosition("b")]).toEqual([1, null])
    page.open = false
    expect(queuePosition("a")).toBeNull()
    page.open = true
    leave.forEach((l) => l())
  })
})
