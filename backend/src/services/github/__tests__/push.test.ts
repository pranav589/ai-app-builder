import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  buildTreeEntries,
  defaultCommitMessage,
  pushProject,
  type PushStep,
} from "../push"
import * as api from "../api"

class MockGithubApiError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message)
    this.name = "GithubApiError"
  }
}

vi.mock("../api", () => ({
  createBlob: vi.fn(),
  createRepo: vi.fn(),
  getRef: vi.fn(),
  getCommit: vi.fn(),
  getTreeRecursive: vi.fn(),
  createTree: vi.fn(),
  createCommit: vi.fn(),
  createRef: vi.fn(),
  updateRef: vi.fn(),
  initEmptyRepo: vi.fn(),
  GithubApiError: class MockGithubApiError extends Error {
    constructor(message: string, readonly status = 409) {
      super(message)
      this.name = "GithubApiError"
    }
  },
}))

describe("push helpers", () => {
  it("buildTreeEntries produces a blob entry for every file", () => {
    const files = {
      "app/index.tsx": "export default function Screen() {}",
      "package.json": '{"name": "app"}',
    }
    const entries = buildTreeEntries(files)
    expect(entries).toEqual([
      {
        path: "app/index.tsx",
        mode: "100644",
        type: "blob",
        content: "export default function Screen() {}",
      },
      {
        path: "package.json",
        mode: "100644",
        type: "blob",
        content: '{"name": "app"}',
      },
    ])
  })

  it("defaultCommitMessage formats correctly for first push and updates", () => {
    expect(defaultCommitMessage(1, "Store App", true)).toBe("Export Store App: 1 file")
    expect(defaultCommitMessage(12, "Store App", true)).toBe("Export Store App: 12 files")
    expect(defaultCommitMessage(1, "Store App", false)).toBe("Update Store App: 1 file")
    expect(defaultCommitMessage(5, "Store App", false)).toBe("Update Store App: 5 files")
  })
})

describe("pushProject orchestration", () => {
  const token = "gh_secret_token"
  const files = {
    "app/index.tsx": "export default function App() {}",
    "README.md": "# Readme",
  }

  beforeEach(() => {
    vi.resetAllMocks()
    // A repo with an existing branch: its head commit, and a tree of files.
    vi.mocked(api.getCommit).mockResolvedValue({ sha: "c", tree: { sha: "head_tree" } })
    vi.mocked(api.getTreeRecursive).mockResolvedValue([])
  })

  it("uploads binary files as blobs and puts them in the tree by sha", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47])
    vi.mocked(api.getRef).mockResolvedValueOnce({ ref: "refs/heads/main", object: { sha: "parent", type: "commit" } })
    vi.mocked(api.createBlob).mockResolvedValueOnce({ sha: "blob_sha_icon" })
    vi.mocked(api.createTree).mockResolvedValueOnce({ sha: "tree_sha" })
    vi.mocked(api.createCommit).mockResolvedValueOnce({ sha: "c1", html_url: "", tree: { sha: "tree_sha" } })
    vi.mocked(api.updateRef).mockResolvedValueOnce({ ref: "refs/heads/main", object: { sha: "c1", type: "commit" } })

    await pushProject(token, {
      target: { kind: "existing", owner: "o", name: "r" },
      branch: { mode: "existing" },
      message: "m",
      files,
      binaries: { "assets/store/icon.png": png },
    })

    expect(api.createBlob).toHaveBeenCalledWith(token, "o", "r", png)
    const tree = vi.mocked(api.createTree).mock.calls[0][3]
    expect(tree).toContainEqual({ path: "assets/store/icon.png", mode: "100644", type: "blob", sha: "blob_sha_icon" })
    expect(tree).toContainEqual({ path: "README.md", mode: "100644", type: "blob", content: "# Readme" })
  })

  it("scenario 1: pushes to a new empty repository (no parent commit, creates branch ref)", async () => {
    const steps: PushStep[] = []
    vi.mocked(api.createRepo).mockResolvedValueOnce({
      id: 123,
      name: "new-repo",
      full_name: "testuser/new-repo",
      owner: { login: "testuser" },
      private: true,
      html_url: "https://github.com/testuser/new-repo",
    })
    vi.mocked(api.getRef).mockResolvedValueOnce(null) // 404 for empty repo branch
    vi.mocked(api.createTree).mockResolvedValueOnce({ sha: "tree_sha_1" })
    vi.mocked(api.createCommit).mockResolvedValueOnce({
      sha: "commit_sha_1",
      html_url: "https://github.com/testuser/new-repo/commit/commit_sha_1",
      tree: { sha: "tree_sha_1" },
    })
    vi.mocked(api.createRef).mockResolvedValueOnce({
      ref: "refs/heads/main",
      object: { sha: "commit_sha_1", type: "commit" },
    })

    const result = await pushProject(token, {
      target: { kind: "create", name: "new-repo", private: true },
      branch: { mode: "existing" },
      message: "Export new-repo: 2 files",
      files,
      onProgress: (step) => steps.push(step),
    })

    expect(steps).toEqual([
      "resolving-repo",
      "reading-branch",
      "building-tree",
      "committing",
      "updating-branch",
    ])

    expect(api.createRepo).toHaveBeenCalledWith(token, { name: "new-repo", private: true })
    expect(api.getRef).toHaveBeenCalledWith(token, "testuser", "new-repo", "heads/main")
    expect(api.createTree).toHaveBeenCalledWith(token, "testuser", "new-repo", [
      { path: "app/index.tsx", mode: "100644", type: "blob", content: files["app/index.tsx"] },
      { path: "README.md", mode: "100644", type: "blob", content: files["README.md"] },
    ], undefined) // an empty repo has no tree to build on

    expect(api.createCommit).toHaveBeenCalledWith(token, "testuser", "new-repo", {
      message: "Export new-repo: 2 files",
      tree: "tree_sha_1",
      parents: [],
    })
    expect(api.createRef).toHaveBeenCalledWith(token, "testuser", "new-repo", "main", "commit_sha_1")
    expect(api.updateRef).not.toHaveBeenCalled()

    expect(result).toEqual({
      owner: "testuser",
      name: "new-repo",
      branch: "main",
      commitSha: "commit_sha_1",
      htmlUrl: "https://github.com/testuser/new-repo/commit/commit_sha_1",
    })
  })

  it("scenario 2: pushes to an existing branch fast-forward (has parent commit, updates branch ref)", async () => {
    const steps: PushStep[] = []
    vi.mocked(api.getRef).mockResolvedValueOnce({
      ref: "refs/heads/main",
      object: { sha: "parent_sha_10", type: "commit" },
    })
    vi.mocked(api.createTree).mockResolvedValueOnce({ sha: "tree_sha_2" })
    vi.mocked(api.createCommit).mockResolvedValueOnce({
      sha: "commit_sha_2",
      html_url: "https://github.com/org1/existing-repo/commit/commit_sha_2",
      tree: { sha: "tree_sha_2" },
    })
    vi.mocked(api.updateRef).mockResolvedValueOnce({
      ref: "refs/heads/main",
      object: { sha: "commit_sha_2", type: "commit" },
    })

    const result = await pushProject(token, {
      target: { kind: "existing", owner: "org1", name: "existing-repo" },
      branch: { mode: "existing" },
      message: "Update existing-repo: 2 files",
      files,
      linked: {
        repoOwner: "org1",
        repoName: "existing-repo",
        lastBranch: "main",
        lastCommitSha: "parent_sha_10",
      },
      onProgress: (step) => steps.push(step),
    })

    expect(steps).toEqual([
      "resolving-repo",
      "reading-branch",
      "building-tree",
      "committing",
      "updating-branch",
    ])

    expect(api.createRepo).not.toHaveBeenCalled()
    expect(api.getRef).toHaveBeenCalledWith(token, "org1", "existing-repo", "heads/main")
    expect(api.createCommit).toHaveBeenCalledWith(token, "org1", "existing-repo", {
      message: "Update existing-repo: 2 files",
      tree: "tree_sha_2",
      parents: ["parent_sha_10"],
    })
    expect(api.updateRef).toHaveBeenCalledWith(
      token,
      "org1",
      "existing-repo",
      "heads/main",
      "commit_sha_2",
      false
    )
    expect(api.createRef).not.toHaveBeenCalled()

    expect(result).toEqual({
      owner: "org1",
      name: "existing-repo",
      branch: "main",
      commitSha: "commit_sha_2",
      htmlUrl: "https://github.com/org1/existing-repo/commit/commit_sha_2",
    })
  })

  it("scenario 3: creates a new branch off current tip", async () => {
    const steps: PushStep[] = []
    // First call checks whether "export-feature" already exists (it doesn't); second
    // call reads the base branch ("main") to find the tip to branch off of.
    vi.mocked(api.getRef)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        ref: "refs/heads/main",
        object: { sha: "tip_sha_99", type: "commit" },
      })
    vi.mocked(api.createTree).mockResolvedValueOnce({ sha: "tree_sha_3" })
    vi.mocked(api.createCommit).mockResolvedValueOnce({
      sha: "commit_sha_3",
      html_url: "https://github.com/user2/my-app/commit/commit_sha_3",
      tree: { sha: "tree_sha_3" },
    })
    vi.mocked(api.createRef).mockResolvedValueOnce({
      ref: "refs/heads/export-feature",
      object: { sha: "commit_sha_3", type: "commit" },
    })

    const result = await pushProject(token, {
      target: { kind: "existing", owner: "user2", name: "my-app" },
      branch: { mode: "new", name: "export-feature" },
      message: "Update my-app: 2 files",
      files,
      linked: {
        repoOwner: "user2",
        repoName: "my-app",
        lastBranch: "main",
        lastCommitSha: "tip_sha_99",
      },
      onProgress: (step) => steps.push(step),
    })

    expect(steps).toEqual([
      "resolving-repo",
      "reading-branch",
      "building-tree",
      "committing",
      "updating-branch",
    ])

    expect(api.getRef).toHaveBeenNthCalledWith(1, token, "user2", "my-app", "heads/export-feature")
    expect(api.getRef).toHaveBeenNthCalledWith(2, token, "user2", "my-app", "heads/main")
    expect(api.createCommit).toHaveBeenCalledWith(token, "user2", "my-app", {
      message: "Update my-app: 2 files",
      tree: "tree_sha_3",
      parents: ["tip_sha_99"],
    })
    expect(api.createRef).toHaveBeenCalledWith(
      token,
      "user2",
      "my-app",
      "export-feature",
      "commit_sha_3"
    )
    expect(api.updateRef).not.toHaveBeenCalled()

    expect(result).toEqual({
      owner: "user2",
      name: "my-app",
      branch: "export-feature",
      commitSha: "commit_sha_3",
      htmlUrl: "https://github.com/user2/my-app/commit/commit_sha_3",
    })
  })

  it("scenario 4: initializes and recovers when pushing to an empty repo where createTree returns 'Git Repository is empty.'", async () => {
    vi.mocked(api.getRef).mockResolvedValueOnce(null)
    // First createTree fails with 409 Git Repository is empty
    vi.mocked(api.createTree)
      .mockRejectedValueOnce(new api.GithubApiError("Git Repository is empty.", 409))
      .mockResolvedValueOnce({ sha: "tree_sha_empty_recovered" })

    vi.mocked(api.initEmptyRepo).mockResolvedValueOnce({ commitSha: "init_commit_sha" })
    vi.mocked(api.createCommit).mockResolvedValueOnce({
      sha: "commit_sha_4",
      html_url: "https://github.com/user3/empty-repo/commit/commit_sha_4",
      tree: { sha: "tree_sha_empty_recovered" },
    })
    vi.mocked(api.updateRef).mockResolvedValueOnce({
      ref: "refs/heads/main",
      object: { sha: "commit_sha_4", type: "commit" },
    })

    const result = await pushProject(token, {
      target: { kind: "existing", owner: "user3", name: "empty-repo" },
      branch: { mode: "existing" },
      message: "Export empty-repo: 2 files",
      files,
    })

    expect(api.initEmptyRepo).toHaveBeenCalledWith(token, "user3", "empty-repo", "main")
    expect(api.createTree).toHaveBeenCalledTimes(2)
    expect(api.createCommit).toHaveBeenCalledWith(token, "user3", "empty-repo", {
      message: "Export empty-repo: 2 files",
      tree: "tree_sha_empty_recovered",
      parents: ["init_commit_sha"],
    })
    expect(api.updateRef).toHaveBeenCalledWith(
      token,
      "user3",
      "empty-repo",
      "heads/main",
      "commit_sha_4",
      false
    )
    expect(result.commitSha).toBe("commit_sha_4")
  })
})

describe("pushProject on a repo with files", () => {
  const token = "gh_secret_token"
  const app = { "app/index.tsx": "export default function App() {}", "README.md": "# Generated", "package.json": "{}" }
  const node = (path: string, sha: string) => ({ path, type: "blob" as const, sha })
  const target = { kind: "existing" as const, owner: "o", name: "r" }
  const linked = { repoOwner: "o", repoName: "r", lastBranch: "main", lastCommitSha: "last" }

  /** The repo's head is "head" (tree "head_tree"); Tendril's last push was "last" (tree "last_tree"). */
  function repo(headFiles: ReturnType<typeof node>[], lastFiles: ReturnType<typeof node>[]) {
    vi.mocked(api.getRef).mockResolvedValue({ ref: "refs/heads/main", object: { sha: "head", type: "commit" } })
    vi.mocked(api.getCommit).mockImplementation(async (_t, _o, _r, sha) => ({ sha, tree: { sha: `${sha}_tree` } }))
    vi.mocked(api.getTreeRecursive).mockImplementation(async (_t, _o, _r, tree) => (tree === "head_tree" ? headFiles : lastFiles))
    vi.mocked(api.createTree).mockResolvedValue({ sha: "new_tree" })
    vi.mocked(api.createCommit).mockResolvedValue({ sha: "new_commit", html_url: "", tree: { sha: "new_tree" } })
    vi.mocked(api.updateRef).mockResolvedValue({ ref: "refs/heads/main", object: { sha: "new_commit", type: "commit" } })
  }

  const push = (extra: Partial<Parameters<typeof pushProject>[1]> = {}) =>
    pushProject(token, { target, branch: { mode: "existing" }, message: "m", files: app, linked, ...extra })

  beforeEach(() => vi.resetAllMocks())

  it("builds on the branch's current files and leaves the ones it doesn't own alone", async () => {
    repo([node("app/index.tsx", "a"), node("README.md", "mine"), node(".github/workflows/ci.yml", "ci"), node("docs/notes.md", "n")], [node("app/index.tsx", "a")])
    await push()
    const [, , , entries, baseTree] = vi.mocked(api.createTree).mock.calls[0]
    expect(baseTree).toBe("head_tree")
    expect(entries.map((e) => e.path)).toEqual(["app/index.tsx", "package.json"])
  })

  it("deletes app source the app no longer has, and nothing else", async () => {
    repo(
      [node("app/index.tsx", "a"), node("app/old-screen.tsx", "o"), node("components/Gone.tsx", "g"), node("docs/notes.md", "n"), node("kit/Button.tsx", "k")],
      [node("app/index.tsx", "a"), node("app/old-screen.tsx", "o"), node("components/Gone.tsx", "g")]
    )
    await push()
    const entries = vi.mocked(api.createTree).mock.calls[0][3]
    expect(entries.filter((e) => "sha" in e && e.sha === null).map((e) => e.path)).toEqual(["app/old-screen.tsx", "components/Gone.tsx"])
  })

  it("keeps a README that is already on the repo, and writes one on the first push", async () => {
    repo([node("README.md", "mine")], [node("README.md", "mine")])
    await push()
    expect(vi.mocked(api.createTree).mock.calls[0][3].map((e) => e.path)).not.toContain("README.md")

    repo([node("app/index.tsx", "a")], [node("app/index.tsx", "a")])
    await push()
    expect(vi.mocked(api.createTree).mock.calls[1][3].map((e) => e.path)).toContain("README.md")
  })

  it("refuses when the repo's app files changed since Tendril last pushed, naming them", async () => {
    repo([node("app/index.tsx", "edited"), node("app/extra.tsx", "added")], [node("app/index.tsx", "a")])
    await expect(push()).rejects.toMatchObject({ code: "remote_diverged", status: 409, files: ["app/index.tsx", "app/extra.tsx"] })
    expect(api.createTree).not.toHaveBeenCalled()
    expect(api.updateRef).not.toHaveBeenCalled()
  })

  it("pushes anyway when told to overwrite", async () => {
    repo([node("app/index.tsx", "edited")], [node("app/index.tsx", "a")])
    await expect(push({ overwrite: true })).resolves.toMatchObject({ commitSha: "new_commit" })
  })

  it("isn't stopped by the build workflow's own commits or the creator's other files", async () => {
    repo(
      [node("app/index.tsx", "a"), node("package.json", "bumped"), node("package-lock.json", "lock"), node(".github/workflows/ci.yml", "ci"), node("docs/notes.md", "n")],
      [node("app/index.tsx", "a"), node("package.json", "orig")]
    )
    await expect(push()).resolves.toMatchObject({ commitSha: "new_commit" })
  })

  it("refuses when Tendril's last commit is gone, since what changed can't be told", async () => {
    repo([node("app/index.tsx", "a")], [])
    vi.mocked(api.getCommit).mockImplementation(async (_t, _o, _r, sha) => {
      if (sha === "last") throw new api.GithubApiError("Not Found", 404)
      return { sha, tree: { sha: `${sha}_tree` } }
    })
    await expect(push()).rejects.toMatchObject({ code: "remote_diverged", files: [] })
  })

  it("doesn't check for edits when pushing to a new branch", async () => {
    repo([node("app/index.tsx", "edited")], [node("app/index.tsx", "a")])
    vi.mocked(api.getRef).mockResolvedValueOnce(null).mockResolvedValueOnce({ ref: "refs/heads/main", object: { sha: "head", type: "commit" } })
    vi.mocked(api.createRef).mockResolvedValue({ ref: "refs/heads/feature", object: { sha: "new_commit", type: "commit" } })
    await expect(push({ branch: { mode: "new", name: "feature" } })).resolves.toMatchObject({ branch: "feature" })
  })
})
