import { beforeEach, describe, expect, it, vi } from "vitest"

const returning = vi.hoisted(() => vi.fn())
const insertValues = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock("@/db", () => ({
  agentRuns: {},
  agentEvents: {},
  projects: {},
  db: {
    update: () => ({ set: () => ({ where: () => ({ returning, catch: () => undefined }) }) }),
    select: () => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit: async () => [] }) }) }) }),
    insert: () => ({ values: insertValues }),
  },
}))

const { failHeldRuns, holdRun } = await import("../run-store")

beforeEach(() => {
  returning.mockReset()
  insertValues.mockClear()
})

describe("failHeldRuns", () => {
  it("ends each run this process holds with a retryable error, so its project offers Retry at once", async () => {
    returning.mockResolvedValueOnce([{ id: "r1" }])
    holdRun("r1")

    expect(await failHeldRuns()).toBe(1)
    const events = (insertValues.mock.calls[0] as unknown as [{ event: { type: string; retryable?: boolean } }[]])[0].map((r) => r.event)
    expect(events).toEqual([expect.objectContaining({ type: "error", retryable: true }), { type: "done" }])
  })

  it("doesn't count or announce a run that had already finished", async () => {
    returning.mockResolvedValueOnce([])
    holdRun("r2")

    expect(await failHeldRuns()).toBe(0)
    expect(insertValues).not.toHaveBeenCalled()
  })

  it("has nothing to do when no run is held", async () => {
    expect(await failHeldRuns()).toBe(0)
  })
})
