import { beforeEach, describe, expect, it, vi } from "vitest"
import request from "supertest"

const m = vi.hoisted(() => ({
  getCurrentUser: vi.fn(),
  getProjectForUser: vi.fn(),
  getBuild: vi.fn(),
  cancelActiveBuild: vi.fn(),
  cancelWebDeployment: vi.fn(),
  cancelDeviceBuild: vi.fn(),
  listBuildsForProject: vi.fn(),
  limit: vi.fn(),
  getGithubAccess: vi.fn(),
  cancelWorkflowRun: vi.fn(),
}))

vi.mock("../../services/current-user", async (orig) => ({ ...(await orig<typeof import("../../services/current-user")>()), getCurrentUser: m.getCurrentUser }))
vi.mock("@/db/projects", async (orig) => ({ ...(await orig<typeof import("@/db/projects")>()), getProjectForUser: m.getProjectForUser }))
vi.mock("../../services/publish/builds", async (orig) => ({
  ...(await orig<typeof import("../../services/publish/builds")>()),
  getBuild: m.getBuild,
  cancelActiveBuild: m.cancelActiveBuild,
  listBuildsForProject: m.listBuildsForProject,
}))
vi.mock("../../services/publish/web-deploy", async (orig) => ({
  ...(await orig<typeof import("../../services/publish/web-deploy")>()),
  cancelWebDeployment: m.cancelWebDeployment,
}))
vi.mock("../../services/github/connect", async (orig) => ({ ...(await orig<typeof import("../../services/github/connect")>()), getAccess: m.getGithubAccess }))
vi.mock("../../services/github/api", async (orig) => ({ ...(await orig<typeof import("../../services/github/api")>()), cancelWorkflowRun: m.cancelWorkflowRun }))
vi.mock("../../services/device/build", async (orig) => ({ ...(await orig<typeof import("../../services/device/build")>()), cancelDeviceBuild: m.cancelDeviceBuild }))
vi.mock("@/db", async (orig) => ({
  ...(await orig<typeof import("@/db")>()),
  db: { select: () => ({ from: () => ({ where: () => ({ limit: m.limit }) }) }) },
}))

const { app } = await import("../../index")

const auth = { Authorization: "Bearer token" }
const json = "application/json"

beforeEach(() => {
  vi.clearAllMocks()
  m.limit.mockReset()
  m.getCurrentUser.mockResolvedValue({ id: "u1" })
  m.getProjectForUser.mockResolvedValue({ id: "p1" })
  m.getGithubAccess.mockResolvedValue({ token: "gh" })
  m.cancelWorkflowRun.mockResolvedValue(undefined)
})

describe("GET /api/projects/:id/builds", () => {
  it("lists builds for the owner", async () => {
    m.listBuildsForProject.mockResolvedValue([{ id: "b1" }])
    const res = await request(app).get("/api/projects/p1/builds").set(auth)
    expect(res.status).toBe(200)
    expect(res.body.builds).toEqual([{ id: "b1" }])
  })

  it("404s without reading builds for a project the user does not own", async () => {
    m.getProjectForUser.mockResolvedValue(null)
    const res = await request(app).get("/api/projects/p1/builds").set(auth)
    expect(res.status).toBe(404)
    expect(m.listBuildsForProject).not.toHaveBeenCalled()
  })
})

describe("POST /api/projects/:id/builds/:buildId/stop", () => {
  const stop = (buildId = "b1") => request(app).post(`/api/projects/p1/builds/${buildId}/stop`).set(auth).set("content-type", json).send({})

  it("fails an in-flight build", async () => {
    m.getBuild.mockResolvedValue({ id: "b1", projectId: "p1" })
    m.cancelActiveBuild.mockResolvedValue(true)
    const res = await stop()
    expect(res.status).toBe(200)
    expect(m.cancelActiveBuild).toHaveBeenCalledWith("b1", "Stopped by you.")
  })

  it("also cancels the build's GitHub Actions run", async () => {
    m.getBuild.mockResolvedValue({ id: "b1", projectId: "p1", userId: "u1", repoOwner: "o", repoName: "r", workflowRunId: "42" })
    m.cancelActiveBuild.mockResolvedValue(true)
    expect((await stop()).status).toBe(200)
    expect(m.cancelWorkflowRun).toHaveBeenCalledWith("gh", "o", "r", "42")
  })

  it("still answers 200 when GitHub refuses the cancel (the run already ended)", async () => {
    m.getBuild.mockResolvedValue({ id: "b1", projectId: "p1", userId: "u1", repoOwner: "o", repoName: "r", workflowRunId: "42" })
    m.cancelActiveBuild.mockResolvedValue(true)
    m.cancelWorkflowRun.mockRejectedValueOnce(Object.assign(new Error("Cannot cancel a workflow run that is completed."), { status: 409 }))
    vi.spyOn(console, "warn").mockImplementationOnce(() => {})
    expect((await stop()).status).toBe(200)
  })

  it("404s for a build that belongs to another project", async () => {
    m.getBuild.mockResolvedValue({ id: "b1", projectId: "other" })
    expect((await stop()).status).toBe(404)
    expect(m.cancelActiveBuild).not.toHaveBeenCalled()
  })

  it("409s when the build already finished", async () => {
    m.getBuild.mockResolvedValue({ id: "b1", projectId: "p1" })
    m.cancelActiveBuild.mockResolvedValue(false)
    expect((await stop()).status).toBe(409)
  })

  it("404s when the user does not own the project", async () => {
    m.getProjectForUser.mockResolvedValue(null)
    expect((await stop()).status).toBe(404)
    expect(m.cancelActiveBuild).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/projects/:id/publish/web", () => {
  const stop = () => request(app).delete("/api/projects/p1/publish/web").set(auth)

  it("fails the in-flight deployment", async () => {
    m.cancelWebDeployment.mockResolvedValue({ id: "run1", userId: "u1", repoOwner: "o", repoName: "r", workflowRunId: "77" })
    expect((await stop()).status).toBe(200)
    expect(m.cancelWebDeployment).toHaveBeenCalledWith("p1", "Stopped by you.")
    expect(m.cancelWorkflowRun).toHaveBeenCalledWith("gh", "o", "r", "77")
  })

  it("409s when nothing is running", async () => {
    m.cancelWebDeployment.mockResolvedValue(null)
    expect((await stop()).status).toBe(409)
  })
})

describe("DELETE /api/projects/:id/device-build", () => {
  const stop = () => request(app).delete("/api/projects/p1/device-build").set(auth)

  it("stops the build and answers with the new status", async () => {
    m.cancelDeviceBuild.mockResolvedValue(true)
    // Ownership check, then the status lookup reads the project and the build row.
    m.limit
      .mockResolvedValueOnce([{ id: "p1" }])
      .mockResolvedValueOnce([{ currentVersion: 1 }])
      .mockResolvedValueOnce([{ status: "failed", error: "Stopped by you.", builtVersion: null }])
    const res = await stop()
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ status: "failed", error: "Stopped by you." })
  })

  it("409s when no build is running", async () => {
    m.cancelDeviceBuild.mockResolvedValue(false)
    m.limit.mockResolvedValueOnce([{ id: "p1" }])
    expect((await stop()).status).toBe(409)
  })

  it("404s for a project the user does not own", async () => {
    m.limit.mockResolvedValueOnce([])
    expect((await stop()).status).toBe(404)
    expect(m.cancelDeviceBuild).not.toHaveBeenCalled()
  })
})
