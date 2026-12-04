import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  requirePublishContext: vi.fn(),
  latestUpdatableBuild: vi.fn(),
  activeUpdate: vi.fn(),
  createQueuedUpdate: vi.fn(),
  getUpdate: vi.fn(),
  markUpdateDispatched: vi.fn(),
  markUpdateFailed: vi.fn(),
  markUpdateReady: vi.fn(),
  nativeExportFiles: vi.fn(),
  dispatchProjectWorkflow: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const chain = { from: () => chain, where: () => chain, limit: async () => [{ projectId: "p1", userId: "u1", repoOwner: "o", repoName: "r" }] }
  return { ...actual, db: { select: () => chain } }
})
vi.mock("../publish-context", () => ({
  requirePublishContext: m.requirePublishContext,
  runPublishAndMapErrors: async (_u: string, run: () => Promise<unknown>) => run(),
  publishWebhookUrl: () => "https://tendril.test/api/publish/update-webhook",
}))
vi.mock("../ota-updates", () => ({
  latestUpdatableBuild: m.latestUpdatableBuild,
  activeUpdate: m.activeUpdate,
  createQueuedUpdate: m.createQueuedUpdate,
  getUpdate: m.getUpdate,
  listUpdatesForProject: vi.fn(async () => []),
  markUpdateDispatched: m.markUpdateDispatched,
  markUpdateFailed: m.markUpdateFailed,
  markUpdateReady: m.markUpdateReady,
}))
vi.mock("../native-export", () => ({ nativeExportFiles: m.nativeExportFiles }))
vi.mock("../dispatch", () => ({ dispatchProjectWorkflow: m.dispatchProjectWorkflow }))

const { handleUpdateWebhookEvent, publishUpdate } = await import("../ota.service")
const { createPublishWebhookSignature, projectWebhookSecret } = await import("../webhook-auth")

const build = { id: "b1", platform: "android", version: "1.2.0", nativeHash: "hash-A", finishedAt: new Date() }

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.requirePublishContext.mockResolvedValue({
    project: { name: "Notes", previewScreens: {} },
    linked: { repoOwner: "o", repoName: "r" },
    githubAccess: { token: "gh" },
    expoAccess: { token: "expo" },
  })
  m.latestUpdatableBuild.mockResolvedValue(build)
  m.activeUpdate.mockResolvedValue(null)
  m.nativeExportFiles.mockResolvedValue({ files: { "app.json": "{}" }, binaries: {}, nativeHash: "hash-A" })
  m.createQueuedUpdate.mockImplementation(async (v: Record<string, unknown>) => v)
  m.dispatchProjectWorkflow.mockResolvedValue({})
})

describe("publishUpdate", () => {
  it("refuses when no installed build can take updates yet", async () => {
    m.latestUpdatableBuild.mockResolvedValueOnce(null)
    await expect(publishUpdate("u1", "p1", {})).rejects.toMatchObject({ status: 409, code: "no_updatable_build" })
    expect(m.dispatchProjectWorkflow).not.toHaveBeenCalled()
  })

  it("refuses while another update is publishing", async () => {
    m.activeUpdate.mockResolvedValueOnce({ id: "x" })
    await expect(publishUpdate("u1", "p1", {})).rejects.toMatchObject({ code: "update_in_progress" })
  })

  it("refuses a change that needs a new build, before creating anything", async () => {
    m.nativeExportFiles.mockResolvedValueOnce({ files: {}, binaries: {}, nativeHash: "hash-B" })
    await expect(publishUpdate("u1", "p1", {})).rejects.toMatchObject({ status: 409, code: "needs_new_build" })
    expect(m.createQueuedUpdate).not.toHaveBeenCalled()
  })

  it("refuses an over-long message", async () => {
    await expect(publishUpdate("u1", "p1", { message: "x".repeat(201) })).rejects.toMatchObject({ status: 400 })
  })

  it("builds the files at the installed build's version and dispatches the update workflow", async () => {
    const res = await publishUpdate("u1", "p1", { message: "  Fix the empty state  " })
    expect(res.ok).toBe(true)
    expect(m.nativeExportFiles).toHaveBeenCalledWith(expect.objectContaining({ version: "1.2.0" }))
    const call = m.dispatchProjectWorkflow.mock.calls[0][0]
    expect(call.workflowFileName).toBe("eas-update.yml")
    expect(call.workflowInputs).toEqual({ update_id: res.updateId, message: "Fix the empty state" })
    expect(Object.keys(call.exportFiles)).toEqual(expect.arrayContaining([".github/workflows/eas-update.yml", ".github/scripts/report-update.js"]))
  })

  it("marks the update failed when the dispatch throws", async () => {
    m.dispatchProjectWorkflow.mockRejectedValueOnce(new Error("push rejected"))
    await expect(publishUpdate("u1", "p1", {})).rejects.toThrow("push rejected")
    expect(m.markUpdateFailed).toHaveBeenCalledWith(expect.any(String), { error: "push rejected" })
  })
})

describe("handleUpdateWebhookEvent", () => {
  const body = (p: Record<string, unknown>) => JSON.stringify({ updateId: "up1", ...p })
  const signed = (raw: string, projectId = "p1") => createPublishWebhookSignature(raw, projectWebhookSecret(projectId)!)
  process.env.PUBLISH_WEBHOOK_SECRET = "master-secret"

  it("treats an unknown update like a bad signature", async () => {
    m.getUpdate.mockResolvedValueOnce(null)
    await expect(handleUpdateWebhookEvent(body({}), signed(body({})))).rejects.toMatchObject({ status: 401 })
  })

  it("rejects a bad signature, checked against the update's own project", async () => {
    m.getUpdate.mockResolvedValueOnce({ id: "up1", projectId: "p1", status: "publishing" })
    // Signed with another project's key.
    const raw = body({ status: "ready" })
    await expect(handleUpdateWebhookEvent(raw, signed(raw, "p2"))).rejects.toMatchObject({ status: 401 })
    expect(m.markUpdateReady).not.toHaveBeenCalled()
  })

  it("records a published update with its group id", async () => {
    m.getUpdate.mockResolvedValueOnce({ id: "up1", projectId: "p1", status: "publishing" })
    const raw = body({ status: "ready", groupId: "g-1", workflowRunUrl: "https://gh/run" })
    await handleUpdateWebhookEvent(raw, signed(raw))
    expect(m.markUpdateReady).toHaveBeenCalledWith("up1", { groupId: "g-1", workflowRunUrl: "https://gh/run" })
  })

  it("records a failure, and ignores reports for a finished update", async () => {
    m.getUpdate.mockResolvedValueOnce({ id: "up1", projectId: "p1", status: "publishing" })
    const failed = body({ status: "failed", error: "eas update failed" })
    await handleUpdateWebhookEvent(failed, signed(failed))
    expect(m.markUpdateFailed).toHaveBeenCalledWith("up1", { error: "eas update failed", workflowRunUrl: null })

    m.getUpdate.mockResolvedValueOnce({ id: "up1", projectId: "p1", status: "ready" })
    const late = body({ status: "failed" })
    expect(await handleUpdateWebhookEvent(late, signed(late))).toEqual({ ok: true, alreadyFinished: true })
  })
})
