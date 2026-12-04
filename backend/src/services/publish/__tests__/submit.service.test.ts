import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  getBuild: vi.fn(),
  getStoreSecret: vi.fn(),
  getStoreSettings: vi.fn(),
  saveAscAppId: vi.fn(),
  requirePublishContext: vi.fn(),
  activeSubmissionForBuild: vi.fn(),
  createQueuedSubmission: vi.fn(),
  finishSubmission: vi.fn(),
  getSubmission: vi.fn(),
  markSubmissionDispatched: vi.fn(),
  nativeExportFiles: vi.fn(),
  dispatchProjectWorkflow: vi.fn(),
  upsertRepoSecret: vi.fn(),
}))

vi.mock("../builds", () => ({ getBuild: m.getBuild }))
vi.mock("../../store-credentials/store-credentials.service", () => ({ getStoreSecret: m.getStoreSecret }))
vi.mock("../../store/store-settings.service", () => ({ getStoreSettings: m.getStoreSettings, saveAscAppId: m.saveAscAppId }))
vi.mock("../publish-context", () => ({
  requirePublishContext: m.requirePublishContext,
  runPublishAndMapErrors: async (_u: string, run: () => Promise<unknown>) => run(),
  publishWebhookUrl: () => "https://tendril.test/api/publish/submit-webhook",
}))
vi.mock("../store-submissions", () => ({
  activeSubmissionForBuild: m.activeSubmissionForBuild,
  createQueuedSubmission: m.createQueuedSubmission,
  finishSubmission: m.finishSubmission,
  getSubmission: m.getSubmission,
  listSubmissionsForProject: vi.fn(async () => []),
  markSubmissionDispatched: m.markSubmissionDispatched,
}))
vi.mock("../native-export", () => ({ nativeExportFiles: m.nativeExportFiles }))
vi.mock("../dispatch", () => ({ dispatchProjectWorkflow: m.dispatchProjectWorkflow }))
vi.mock("../github-secrets", () => ({ upsertRepoSecret: m.upsertRepoSecret }))

const { applySubmitReport, submitBuild } = await import("../submit.service")

const aab = { id: "b1", projectId: "p1", platform: "android", format: "aab", status: "ready", easBuildId: "eas-1", version: "1.2.0" }
const ipa = { ...aab, id: "b2", platform: "ios", format: "ipa", easBuildId: "eas-2" }
const playKey = { kind: "google_play_sa", json: '{"type":"service_account"}' }
const appleKey = { kind: "apple_asc_key", key: { keyId: "ABC123DEFG", issuerId: "iss", p8: "pem" } }

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.getStoreSettings.mockResolvedValue({ readiness: [], ascAppId: null, bundleId: "com.me.notes" })
  m.requirePublishContext.mockResolvedValue({
    project: { name: "Notes", previewScreens: {} },
    linked: { repoOwner: "o", repoName: "r" },
    githubAccess: { token: "gh" },
    expoAccess: { token: "expo" },
  })
  m.activeSubmissionForBuild.mockResolvedValue(null)
  m.createQueuedSubmission.mockImplementation(async (v: Record<string, unknown>) => v)
  m.nativeExportFiles.mockResolvedValue({ files: { "app.json": "{}" }, binaries: {}, nativeHash: "h" })
  m.dispatchProjectWorkflow.mockResolvedValue({})
})

describe("submitBuild", () => {
  it("refuses builds that can't go to a store", async () => {
    m.getBuild.mockResolvedValueOnce({ ...aab, projectId: "other" })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ status: 404 })
    m.getBuild.mockResolvedValueOnce({ ...aab, status: "building" })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ code: "build_not_ready" })
    m.getBuild.mockResolvedValueOnce({ ...aab, format: "apk" })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ code: "apk_not_submittable" })
  })

  it("needs a key of the build's store", async () => {
    m.getBuild.mockResolvedValue(aab)
    await expect(submitBuild("u1", "p1", "b1", {})).rejects.toMatchObject({ code: "credential_required" })
    m.getStoreSecret.mockResolvedValueOnce(appleKey)
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ code: "wrong_credential" })
  })

  it("is blocked by the privacy URL, icon and bundle ID, but not by permission texts", async () => {
    m.getBuild.mockResolvedValue(aab)
    m.getStoreSecret.mockResolvedValue(playKey)
    m.getStoreSettings.mockResolvedValueOnce({ readiness: [{ id: "privacy", level: "warn", message: "No privacy policy URL." }], ascAppId: null })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ code: "not_ready", message: expect.stringContaining("privacy") })

    m.getStoreSettings.mockResolvedValueOnce({ readiness: [{ id: "permission:camera", level: "warn", message: "Camera" }], ascAppId: null })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).resolves.toMatchObject({ ok: true })
  })

  it("sends an Android build to the chosen track with the Play key as a repo secret", async () => {
    m.getBuild.mockResolvedValue(aab)
    m.getStoreSecret.mockResolvedValue(playKey)
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1", track: "nightly" })).rejects.toMatchObject({ code: "invalid_track" })

    await submitBuild("u1", "p1", "b1", { credentialId: "c1", track: "beta" })
    expect(m.upsertRepoSecret).toHaveBeenCalledWith("gh", "o", "r", "GOOGLE_PLAY_SERVICE_ACCOUNT", playKey.json)
    const opts = m.dispatchProjectWorkflow.mock.calls[0][0]
    expect(opts.workflowFileName).toBe("eas-submit.yml")
    expect(opts.workflowInputs).toMatchObject({ platform: "android", eas_build_id: "eas-1", track: "beta", asc_app_id: "" })
    expect(Object.keys(opts.exportFiles)).toEqual(expect.arrayContaining([".github/workflows/eas-submit.yml", ".github/scripts/configure-submit.js", ".github/scripts/report-submit.js"]))
    expect(m.nativeExportFiles).toHaveBeenCalledWith(expect.objectContaining({ version: "1.2.0" }))
  })

  it("needs the App Store Connect app ID for iOS, and remembers it", async () => {
    m.getBuild.mockResolvedValue(ipa)
    m.getStoreSecret.mockResolvedValue(appleKey)
    await expect(submitBuild("u1", "p1", "b2", { credentialId: "c1" })).rejects.toMatchObject({ code: "asc_app_id_required" })

    await submitBuild("u1", "p1", "b2", { credentialId: "c1", ascAppId: " 1234567890 " })
    expect(m.saveAscAppId).toHaveBeenCalledWith("p1", "1234567890")
    expect(m.upsertRepoSecret).toHaveBeenCalledWith("gh", "o", "r", "ASC_API_KEY", JSON.stringify(appleKey.key))
    expect(m.dispatchProjectWorkflow.mock.calls[0][0].workflowInputs).toMatchObject({ platform: "ios", asc_app_id: "1234567890", track: "" })
  })

  it("refuses a second submission of the same build while one runs", async () => {
    m.getBuild.mockResolvedValue(aab)
    m.getStoreSecret.mockResolvedValue(playKey)
    m.activeSubmissionForBuild.mockResolvedValueOnce({ id: "s0" })
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toMatchObject({ code: "submission_in_progress" })
    expect(m.createQueuedSubmission).not.toHaveBeenCalled()
  })

  it("marks the submission failed when the dispatch fails", async () => {
    m.getBuild.mockResolvedValue(aab)
    m.getStoreSecret.mockResolvedValue(playKey)
    m.dispatchProjectWorkflow.mockRejectedValueOnce(new Error("push failed"))
    await expect(submitBuild("u1", "p1", "b1", { credentialId: "c1" })).rejects.toThrow("push failed")
    expect(m.finishSubmission).toHaveBeenCalledWith(expect.any(String), { status: "failed", error: "push failed" })
  })
})

describe("applySubmitReport", () => {
  const row = { id: "s1", projectId: "p1", status: "submitting" } as never

  it("records success or the failure's log tail, and never reopens a finished submission", async () => {
    await applySubmitReport(row, { status: "submitted", workflowRunUrl: "https://gh/run" })
    expect(m.finishSubmission).toHaveBeenCalledWith("s1", { status: "submitted", workflowRunUrl: "https://gh/run" })

    await applySubmitReport(row, { status: "failed", error: "Package not found" })
    expect(m.finishSubmission).toHaveBeenLastCalledWith("s1", { status: "failed", error: "Package not found", workflowRunUrl: null })

    expect(await applySubmitReport({ ...(row as object), status: "submitted" } as never, { status: "failed" })).toEqual({ ok: true, alreadyFinished: true })
  })
})
