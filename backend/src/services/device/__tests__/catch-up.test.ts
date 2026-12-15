import { beforeEach, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ limit: vi.fn(), live: vi.fn(), followed: vi.fn() }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: m.limit }) }) }) },
}))
vi.mock("../hot", async (orig) => ({ ...(await orig<typeof import("../hot")>()), isLive: m.live, isFollowed: m.followed }))

import { catchUpMessage } from "../device.service"

beforeEach(() => {
  m.limit.mockResolvedValue([{ s3Prefix: "device/p1/b2/" }])
  m.live.mockReturnValue(false)
  m.followed.mockReturnValue(false)
})

it("answers with the stored build only when the phone doesn't have it", async () => {
  expect(await catchUpMessage("p1", { have: "b1", dev: false, again: true })).toEqual({ type: "build", id: "b2", live: false })
  expect(await catchUpMessage("p1", { have: "b2", dev: false, again: true })).toBeNull()
  m.limit.mockResolvedValue([])
  expect(await catchUpMessage("p1", { have: "", dev: false, again: false })).toBeNull()
})

it("reloads a development app that lost Fast Refresh, but never one that has only just loaded", async () => {
  m.live.mockReturnValue(true)
  expect(await catchUpMessage("p1", { have: "b2", dev: true, again: true })).toEqual({ type: "reload" })
  expect(await catchUpMessage("p1", { have: "b1", dev: true, again: false })).toEqual({ type: "build", id: "b2", live: true })
  m.followed.mockReturnValue(true)
  expect(await catchUpMessage("p1", { have: "b2", dev: true, again: true })).toBeNull()
})
