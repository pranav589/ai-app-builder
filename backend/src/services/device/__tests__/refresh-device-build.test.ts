import { afterEach, beforeEach, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ limit: vi.fn(), start: vi.fn(), running: vi.fn() }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: (cols: object) => ({ from: () => ({ where: () => ({ limit: () => m.limit(cols) }) }) }) },
}))
vi.mock("../build", () => ({ startDeviceBuild: m.start, isDeviceBuildRunning: m.running, cancelDeviceBuild: vi.fn() }))

import { refreshDeviceBuild } from "../device.service"

beforeEach(() => {
  vi.useFakeTimers()
  m.limit.mockImplementation(async (cols) => ("builtVersion" in cols ? [{ userId: "u1", platform: "android", builtVersion: 1 }] : [{ userId: "u1", currentVersion: 2, previewScreens: null }]))
})
afterEach(() => {
  vi.useRealTimers()
  m.start.mockReset()
})

it("an edit that lands while a build runs is built once that one is done, so its phone hears about it", async () => {
  m.running.mockReturnValue(true)
  refreshDeviceBuild("p1")
  await vi.advanceTimersByTimeAsync(25_000)
  expect(m.start).not.toHaveBeenCalled()
  m.running.mockReturnValue(false)
  await vi.advanceTimersByTimeAsync(25_000)
  expect(m.start).toHaveBeenCalledTimes(1)
  expect(m.start).toHaveBeenCalledWith(expect.objectContaining({ projectId: "p1", currentVersion: 2 }))
})

it("a theme switch, which makes no new version, is built too, once", async () => {
  m.running.mockReturnValue(false)
  m.limit.mockImplementation(async (cols) => ("builtVersion" in cols ? [{ userId: "u1", platform: "android", builtVersion: 2 }] : [{ userId: "u1", currentVersion: 2, previewScreens: null }]))
  refreshDeviceBuild("p2", { inPlace: true })
  await vi.advanceTimersByTimeAsync(1000)
  expect(m.start).toHaveBeenCalledTimes(1)
  refreshDeviceBuild("p2")
  await vi.advanceTimersByTimeAsync(1000)
  expect(m.start).toHaveBeenCalledTimes(1)
})
