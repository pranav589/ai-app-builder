import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const claimQueuedRuns = vi.hoisted(() => vi.fn())
const executeRun = vi.hoisted(() => vi.fn())
const freeMemoryMb = vi.hoisted(() => vi.fn(() => 8000))

vi.mock("../run-store", () => ({ claimQueuedRuns, pruneFinishedRuns: async () => 0 }))
vi.mock("../execute", () => ({ executeRun }))
vi.mock("../../ops/memory-watch", () => ({ freeMemoryMb }))

const flush = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  vi.resetModules()
  claimQueuedRuns.mockReset()
  executeRun.mockReset()
  freeMemoryMb.mockReturnValue(8000)
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe("run slots", () => {
  it("lets in as many runs as leave the free-memory floor after each one's reserve, up to the ceiling", async () => {
    vi.stubEnv("AGENT_MAX_RUNS", "10")
    vi.stubEnv("AGENT_MIN_FREE_MB", "800")
    const { runSlots } = await import("../dispatcher")
    // 2900 MB free: the first leaves 2900, each further one 200 less, down to the 800 MB floor.
    expect(runSlots(0, 2900)).toBe(10)
    expect(runSlots(0, 1200)).toBe(3)
    expect(runSlots(2, 1200)).toBe(3)
    expect(runSlots(2, 799)).toBe(0)
    expect(runSlots(9, 8000)).toBe(1)
    expect(runSlots(10, 8000)).toBe(0)
  })

  it("always lets one run in when nothing is running, however little memory is free", async () => {
    vi.stubEnv("AGENT_MIN_FREE_MB", "800")
    const { runSlots } = await import("../dispatcher")
    expect(runSlots(0, 100)).toBe(1)
  })
})

describe("run dispatcher", () => {
  it("claims no more than AGENT_MAX_RUNS at once, and takes the next run when one finishes", async () => {
    vi.stubEnv("AGENT_MAX_RUNS", "2")
    const finish: (() => void)[] = []
    executeRun.mockImplementation(() => new Promise<void>((r) => finish.push(r)))
    const queue = ["a", "b", "c"].map((id) => ({ id }))
    claimQueuedRuns.mockImplementation(async (limit: number) => queue.splice(0, limit))

    const { startRunDispatcher, wakeRunDispatcher } = await import("../dispatcher")
    startRunDispatcher()
    await flush()
    expect(claimQueuedRuns).toHaveBeenLastCalledWith(2)
    expect(executeRun.mock.calls.map(([row]) => row.id)).toEqual(["a", "b"])

    // Both slots busy: a wake claims nothing.
    claimQueuedRuns.mockClear()
    wakeRunDispatcher()
    await flush()
    expect(claimQueuedRuns).not.toHaveBeenCalled()

    finish[0]()
    await flush()
    await flush()
    expect(claimQueuedRuns).toHaveBeenLastCalledWith(1)
    expect(executeRun.mock.calls.map(([row]) => row.id)).toEqual(["a", "b", "c"])
  })

  it("keeps a reserve for runs that just started, so a wake before their memory shows doesn't let more in", async () => {
    vi.stubEnv("AGENT_MAX_RUNS", "10")
    vi.stubEnv("AGENT_MIN_FREE_MB", "800")
    freeMemoryMb.mockReturnValue(1200)
    executeRun.mockImplementation(() => new Promise<void>(() => {}))
    const queue = Array.from({ length: 6 }, (_, i) => ({ id: `r${i}` }))
    claimQueuedRuns.mockImplementation(async (limit: number) => queue.splice(0, limit))

    const { startRunDispatcher, wakeRunDispatcher, runCapacity } = await import("../dispatcher")
    startRunDispatcher()
    await flush()
    expect(executeRun).toHaveBeenCalledTimes(3)

    // Free memory still reads 1200 MB, but three runs hold 600 MB of reserve: nothing more fits.
    claimQueuedRuns.mockClear()
    wakeRunDispatcher()
    await flush()
    expect(claimQueuedRuns).not.toHaveBeenCalled()
    expect(runCapacity()).toBe(3)
  })
})
