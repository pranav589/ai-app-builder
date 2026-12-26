import { afterEach, describe, expect, it, vi } from "vitest"
import { idleRelease } from "../idle-release"

describe("idleRelease", () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it("releases once the time passes after the last touch, not before", () => {
    vi.useFakeTimers()
    const release = vi.fn()
    const idle = idleRelease(1000, release)
    idle.touch()
    vi.advanceTimersByTime(900)
    idle.touch()
    vi.advanceTimersByTime(900)
    expect(release).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it("does nothing until touched", () => {
    vi.useFakeTimers()
    const release = vi.fn()
    idleRelease(1000, release)
    vi.advanceTimersByTime(5000)
    expect(release).not.toHaveBeenCalled()
  })
})
