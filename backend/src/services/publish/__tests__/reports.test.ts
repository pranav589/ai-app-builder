import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ markBuilding: vi.fn(), markReady: vi.fn(), markFailed: vi.fn(), updateEasProject: vi.fn(async () => undefined) }))
vi.mock("../builds", () => ({ markBuilding: m.markBuilding, markReady: m.markReady, markFailed: m.markFailed }))
vi.mock("../app-identity", () => ({ updateEasProject: m.updateEasProject }))
vi.mock("../web-deploy", () => ({}))

const { applyBuildReport } = await import("../reports")

type Build = Parameters<typeof applyBuildReport>[0]
const build = (status: string) => ({ id: "b1", projectId: "p1", status }) as unknown as Build

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockClear()
})

describe("applyBuildReport", () => {
  it("marks the build as building on the workflow's stage ping", async () => {
    expect(await applyBuildReport(build("dispatching"), { buildId: "b1", stage: "building" })).toEqual({ ok: true, stage: "building" })
    expect(m.markBuilding).toHaveBeenCalledWith("b1")
    expect(m.markReady).not.toHaveBeenCalled()
  })

  it("records a ready build with its artifact and the EAS project", async () => {
    await applyBuildReport(build("building"), { status: "ready", artifactUrl: "https://expo.dev/a.apk", easProjectId: "eas-1", expoOwner: "ann" })
    expect(m.markReady).toHaveBeenCalledWith("b1", expect.objectContaining({ artifactUrl: "https://expo.dev/a.apk" }))
    expect(m.updateEasProject).toHaveBeenCalledWith("p1", { easProjectId: "eas-1", expoOwner: "ann" })
  })

  it("never reopens a finished build, so a late webhook and the sweeper can both deliver", async () => {
    expect(await applyBuildReport(build("ready"), { status: "failed" })).toEqual({ ok: true, alreadyFinished: true })
    expect(await applyBuildReport(build("failed"), { stage: "building" })).toEqual({ ok: true, alreadyFinished: true })
    expect(m.markFailed).not.toHaveBeenCalled()
    expect(m.markBuilding).not.toHaveBeenCalled()
  })
})
