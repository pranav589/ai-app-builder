import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  link: null as Record<string, unknown> | null,
  updates: [] as Record<string, unknown>[],
  getAccess: vi.fn(),
  markRevoked: vi.fn(),
  activeRun: vi.fn(),
  getRef: vi.fn(),
  getCommit: vi.fn(),
  getTreeRecursive: vi.fn(),
  getBlob: vi.fn(),
  verifyChange: vi.fn(),
  commitSnapshot: vi.fn(),
  refreshDeviceBuild: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const project = { id: "p1", userId: "u1", previewScreens: { screens: [], files: { "app/home.tsx": "old" } } }
  const select = { from: (t: unknown) => ({ where: () => ({ limit: async () => (t === actual.projects ? [project] : m.link ? [m.link] : []) }) }) }
  return {
    ...actual,
    db: {
      select: () => select,
      update: () => ({ set: (v: Record<string, unknown>) => ({ where: async () => void m.updates.push(v) }) }),
    },
  }
})
vi.mock("../connect", () => ({ getAccess: m.getAccess, markRevoked: m.markRevoked }))
vi.mock("../../agent/run-store", () => ({ activeRun: m.activeRun }))
vi.mock("../../device/device.service", () => ({ refreshDeviceBuild: m.refreshDeviceBuild }))
vi.mock("../../versions/store", () => ({ commitSnapshot: m.commitSnapshot }))
vi.mock("../../verify/pipeline", () => ({ verifyChange: m.verifyChange, formatDiagnostics: () => "TS2322: bad type" }))
vi.mock("../api", () => ({
  getRef: m.getRef,
  getCommit: m.getCommit,
  getTreeRecursive: m.getTreeRecursive,
  getBlob: m.getBlob,
  GithubApiError: class GithubApiError extends Error {
    constructor(message: string, readonly status = 500, readonly code?: string) {
      super(message)
    }
  },
}))

const { pullFromGithub } = await import("../pull")

const node = (path: string, sha: string) => ({ path, type: "blob" as const, sha })

/** The repo's head is "head" and Tendril's last push was "last"; each commit's tree holds the given files. */
function repo(head: ReturnType<typeof node>[], last: ReturnType<typeof node>[]) {
  m.getRef.mockResolvedValue({ ref: "refs/heads/main", object: { sha: "head", type: "commit" } })
  m.getCommit.mockImplementation(async (_t: string, _o: string, _r: string, sha: string) => ({ sha, tree: { sha: `${sha}_tree` } }))
  m.getTreeRecursive.mockImplementation(async (_t: string, _o: string, _r: string, tree: string) => (tree === "head_tree" ? head : last))
}

beforeEach(() => {
  for (const fn of Object.values(m)) if (typeof fn === "function") fn.mockReset()
  m.updates.length = 0
  m.link = { projectId: "p1", userId: "u1", repoOwner: "o", repoName: "r", lastBranch: "main", lastCommitSha: "last" }
  m.getAccess.mockResolvedValue({ token: "gh" })
  m.activeRun.mockResolvedValue(null)
  m.verifyChange.mockImplementation(async (ws: { files: Record<string, string> }, cs: { files: { path: string; op: string; content?: string }[] }) => ({
    ok: true,
    ws: { files: { ...ws.files, ...Object.fromEntries(cs.files.filter((f) => f.op === "write").map((f) => [f.path, f.content])) } },
  }))
  m.commitSnapshot.mockResolvedValue({ version: 7 })
})

describe("pullFromGithub", () => {
  it("needs a connected account, a linked repo, a baseline, and no agent run", async () => {
    m.getAccess.mockResolvedValueOnce(null)
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "not_connected" })
    m.link = null
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "not_linked" })
    m.link = { ...(m.link ?? {}), projectId: "p1", userId: "u1", repoOwner: "o", repoName: "r", lastBranch: "main", lastCommitSha: null }
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "no_baseline" })
    m.link.lastCommitSha = "last"
    m.activeRun.mockResolvedValueOnce({ id: "run" })
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "run_active", status: 409 })
  })

  it("does nothing when the repo is where Tendril left it", async () => {
    m.getRef.mockResolvedValue({ ref: "refs/heads/main", object: { sha: "last", type: "commit" } })
    await expect(pullFromGithub("u1", "p1")).resolves.toEqual({ status: "up_to_date" })
    expect(m.commitSnapshot).not.toHaveBeenCalled()
  })

  it("commits the repo's app changes as a new version once they pass the checks", async () => {
    repo([node("app/home.tsx", "new"), node("app/extra.tsx", "added"), node("package.json", "bumped"), node("docs/a.md", "d")], [node("app/home.tsx", "old"), node("components/Gone.tsx", "g")])
    m.getBlob.mockImplementation(async (_t: string, _o: string, _r: string, sha: string) => Buffer.from(`code ${sha}`))

    const result = await pullFromGithub("u1", "p1")

    expect(result).toEqual({ status: "pulled", version: 7, changed: ["app/home.tsx", "app/extra.tsx", "components/Gone.tsx"], skipped: ["docs/a.md"] })
    const [, change] = m.verifyChange.mock.calls[0]
    expect(change.intent).toBe("Pulled from GitHub @ head")
    expect(change.files).toEqual([
      { path: "app/home.tsx", op: "write", content: "code new" },
      { path: "app/extra.tsx", op: "write", content: "code added" },
      { path: "components/Gone.tsx", op: "delete" },
    ])
    expect(m.commitSnapshot).toHaveBeenCalledWith("p1", expect.anything(), { author: "u1", intent: "Pulled from GitHub @ head" })
    expect(m.updates).toEqual([expect.objectContaining({ lastCommitSha: "head" })])
    expect(m.refreshDeviceBuild).toHaveBeenCalledWith("p1")
  })

  it("commits nothing when the changes fail the checks, and leaves the baseline where it was", async () => {
    repo([node("app/home.tsx", "new")], [node("app/home.tsx", "old")])
    m.getBlob.mockResolvedValue(Buffer.from("fetch('x')"))
    m.verifyChange.mockResolvedValue({ ok: false, results: [] })
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "pull_rejected", status: 422, message: expect.stringContaining("TS2322") })
    expect(m.commitSnapshot).not.toHaveBeenCalled()
    expect(m.updates).toEqual([])
  })

  it("moves the baseline, without a version, when only files Tendril doesn't pull changed", async () => {
    repo([node("package.json", "bumped"), node("kit/Button.tsx", "edited"), node("README.md", "r")], [node("package.json", "orig"), node("kit/Button.tsx", "kit"), node("README.md", "old")])
    await expect(pullFromGithub("u1", "p1")).resolves.toEqual({ status: "no_app_changes", skipped: ["kit/Button.tsx", "README.md"] })
    expect(m.commitSnapshot).not.toHaveBeenCalled()
    expect(m.updates).toEqual([expect.objectContaining({ lastCommitSha: "head" })])
  })

  it("refuses binary files and a rewritten history", async () => {
    repo([node("app/logo.tsx", "bin")], [])
    m.getBlob.mockResolvedValue(Buffer.from([1, 0, 2]))
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "pull_rejected" })

    const { GithubApiError } = await import("../api")
    m.getCommit.mockImplementation(async (_t: string, _o: string, _r: string, sha: string) => {
      if (sha === "last") throw new GithubApiError("Not Found", 404)
      return { sha, tree: { sha: `${sha}_tree` } }
    })
    await expect(pullFromGithub("u1", "p1")).rejects.toMatchObject({ code: "history_changed" })
  })
})
