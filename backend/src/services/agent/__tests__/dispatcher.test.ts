import { afterEach, describe, expect, it, vi } from "vitest"

const claimQueuedRuns = vi.hoisted(() => vi.fn())
const executeRun = vi.hoisted(() => vi.fn())

vi.mock("../run-store", () => ({ claimQueuedRuns, pruneFinishedRuns: async () => 0 }))
vi.mock("../execute", () => ({ executeRun }))

const flush = () => new Promise((r) => setTimeout(r, 0))

afterEach(() => {
  vi.unstubAllEnvs()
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
})
