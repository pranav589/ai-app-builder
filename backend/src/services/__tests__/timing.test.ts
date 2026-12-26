import { afterEach, describe, expect, it, vi } from "vitest"
import { logTiming } from "../timing"

describe("logTiming", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it("keeps going when TIMING_LOG_FILE can't be written", () => {
    vi.stubEnv("TIMING_LOG_FILE", "/no/such/dir/timing.log")
    vi.spyOn(console, "info").mockImplementation(() => {})
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    expect(() => logTiming("p", "step", 12)).not.toThrow()
    expect(() => logTiming("p", "step", 13)).not.toThrow()
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
