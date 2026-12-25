import { beforeEach, describe, expect, it, vi } from "vitest"

const releases = vi.hoisted(() => ({ failStaleBuilds: vi.fn(), lastBuildStartedAt: vi.fn(), startBuild: vi.fn(), finishBuild: vi.fn() }))
vi.mock("../releases", () => releases)
vi.mock("@/lib/device/tendril-app", () => ({ tendrilAppVersion: () => 5 }))

const fetchMock = vi.fn()
vi.stubGlobal("fetch", fetchMock)

const { releaseTick } = await import("../dispatch")

const DAY = 24 * 60 * 60 * 1000
const now = Date.parse("2026-12-23T12:00:00Z")

beforeEach(() => {
  vi.clearAllMocks()
  process.env.GITHUB_RELEASE_TOKEN = "t"
  process.env.GITHUB_RELEASE_REPO = "o/r"
  releases.startBuild.mockResolvedValue({ since: 6, packages: { x: { version: "1.0.0", since: 6 } } })
  fetchMock.mockResolvedValue({ ok: true, status: 204 })
})

describe("releaseTick", () => {
  it("gives up on stale builds before anything else", async () => {
    releases.lastBuildStartedAt.mockResolvedValue(new Date(now - 1000))
    await releaseTick(now)
    expect(releases.failStaleBuilds).toHaveBeenCalled()
  })

  it("starts nothing within a day of the last build, even after a restart", async () => {
    releases.lastBuildStartedAt.mockResolvedValue(new Date(now - DAY + 60_000))
    await releaseTick(now)
    expect(releases.startBuild).not.toHaveBeenCalled()
  })

  it("starts a build a day after the last, for the next app version", async () => {
    releases.lastBuildStartedAt.mockResolvedValue(new Date(now - DAY - 1))
    await releaseTick(now)
    expect(releases.startBuild).toHaveBeenCalledWith(6)
    expect(fetchMock).toHaveBeenCalledWith("https://api.github.com/repos/o/r/dispatches", expect.objectContaining({ method: "POST" }))
  })

  it("starts the first build when there never was one", async () => {
    releases.lastBuildStartedAt.mockResolvedValue(null)
    await releaseTick(now)
    expect(releases.startBuild).toHaveBeenCalled()
  })

  it("puts the packages back when GitHub refuses", async () => {
    releases.lastBuildStartedAt.mockResolvedValue(null)
    fetchMock.mockResolvedValue({ ok: false, status: 404 })
    await expect(releaseTick(now)).rejects.toThrow("404")
    expect(releases.finishBuild).toHaveBeenCalledWith(6, false)
  })
})
