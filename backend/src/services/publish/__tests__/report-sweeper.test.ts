import JSZip from "jszip"
import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  getGithubAccess: vi.fn(),
  getWorkflowRun: vi.fn(),
  listRunArtifacts: vi.fn(),
  downloadArtifactZip: vi.fn(),
}))

vi.mock("../../github/connect", () => ({ getAccess: m.getGithubAccess }))
vi.mock("../../github/api", async (orig) => ({
  ...(await orig<typeof import("../../github/api")>()),
  getWorkflowRun: m.getWorkflowRun,
  listRunArtifacts: m.listRunArtifacts,
  downloadArtifactZip: m.downloadArtifactZip,
}))

const { settle } = await import("../report-sweeper")
const { GithubApiError } = await import("../../github/api")

async function reportZip(report: Record<string, unknown>) {
  const zip = new JSZip()
  zip.file("tendril-report.json", JSON.stringify(report))
  return zip.generateAsync({ type: "nodebuffer" })
}

const item = () => ({
  label: "build b1",
  userId: "u1",
  owner: "o",
  repo: "r",
  runId: "42",
  apply: vi.fn(async () => undefined),
  fail: vi.fn(async () => undefined),
})

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset()
  m.getGithubAccess.mockResolvedValue({ token: "gh" })
})

describe("settle", () => {
  it("leaves an item alone while its GitHub run is still going", async () => {
    m.getWorkflowRun.mockResolvedValueOnce({ status: "in_progress", conclusion: null, html_url: "u" })
    const p = item()
    expect(await settle(p)).toBe("waiting")
    expect(m.listRunArtifacts).not.toHaveBeenCalled()
    expect(p.apply).not.toHaveBeenCalled()
  })

  it("applies the report the run saved, exactly as written", async () => {
    const report = { buildId: "b1", status: "ready", artifactUrl: "https://expo.dev/a.apk" }
    m.getWorkflowRun.mockResolvedValueOnce({ status: "completed", conclusion: "failure", html_url: "u" })
    m.listRunArtifacts.mockResolvedValueOnce([{ id: 7, name: "tendril-report", expired: false }])
    m.downloadArtifactZip.mockResolvedValueOnce(await reportZip(report))
    const p = item()
    expect(await settle(p)).toBe("applied")
    expect(m.downloadArtifactZip).toHaveBeenCalledWith("gh", "o", "r", 7)
    expect(p.apply).toHaveBeenCalledWith(report)
  })

  it("fails the item with a link when the finished run saved no report", async () => {
    m.getWorkflowRun.mockResolvedValueOnce({ status: "completed", conclusion: "cancelled", html_url: "https://github.com/o/r/actions/runs/42" })
    m.listRunArtifacts.mockResolvedValueOnce([{ id: 8, name: "something-else", expired: false }])
    const p = item()
    expect(await settle(p)).toBe("failed")
    expect(p.fail).toHaveBeenCalledWith(expect.stringMatching(/cancelled/), "https://github.com/o/r/actions/runs/42")
  })

  it("ignores an expired report artifact", async () => {
    m.getWorkflowRun.mockResolvedValueOnce({ status: "completed", conclusion: "success", html_url: "u" })
    m.listRunArtifacts.mockResolvedValueOnce([{ id: 9, name: "tendril-report", expired: true }])
    const p = item()
    expect(await settle(p)).toBe("failed")
    expect(m.downloadArtifactZip).not.toHaveBeenCalled()
  })

  it("fails the item when its run no longer exists", async () => {
    m.getWorkflowRun.mockRejectedValueOnce(new GithubApiError("Not Found", 404))
    const p = item()
    expect(await settle(p)).toBe("failed")
    expect(p.fail).toHaveBeenCalled()
  })

  it("does nothing without the creator's GitHub access, and rethrows other GitHub errors", async () => {
    m.getGithubAccess.mockResolvedValueOnce(null)
    expect(await settle(item())).toBe("no-access")
    m.getWorkflowRun.mockRejectedValueOnce(new GithubApiError("Server Error", 502))
    await expect(settle(item())).rejects.toThrow("Server Error")
  })
})
