import { beforeEach, describe, expect, it, vi } from "vitest"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { screenPath } from "@app/shared/app-project/project"
import type { AppManifest } from "@app/shared/manifest/schema"
import { tendrilMetaFile } from "../../app-project/tendril-meta"

const m = vi.hoisted(() => ({
  inserted: [] as { table: unknown; values: Record<string, unknown> }[],
  deleted: 0,
  getAccess: vi.fn(),
  getRepo: vi.fn(),
  getRef: vi.fn(),
  getCommit: vi.fn(),
  getTreeRecursive: vi.fn(),
  getBlob: vi.fn(),
  verifyChange: vi.fn(),
  commitSnapshot: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  return {
    ...actual,
    db: {
      insert: (table: unknown) => ({ values: async (values: Record<string, unknown>) => void m.inserted.push({ table, values }) }),
      delete: () => ({ where: async () => void m.deleted++ }),
    },
  }
})
vi.mock("../connect", () => ({ getAccess: m.getAccess, markRevoked: vi.fn() }))
vi.mock("../../versions/store", () => ({ commitSnapshot: m.commitSnapshot }))
vi.mock("../../verify/pipeline", () => ({ verifyChange: m.verifyChange, formatDiagnostics: () => "TS2322: bad type" }))
vi.mock("../api", () => ({
  getRepo: m.getRepo,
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

const { importFromGithub, parseRepo } = await import("../import")
const { GithubApiError } = await import("../api")
const { projects, projectGithubLinks } = await import("@/db")

const manifest: AppManifest = {
  schemaVersion: 1,
  app: { name: "Habit Tracker", slug: "habit-tracker" },
  screens: {
    home: { title: "Home", presentation: "tab", icon: "home-outline" },
    profile: { title: "Profile", presentation: "tab", icon: "person-outline" },
  },
  navigation: { tabs: ["home", "profile"], initial: "home" },
  collections: {},
  allowedPackages: ["react", "react-native"],
}
const themes = { themes: [{ id: "light", name: "Light", mode: "light" as const, colors: { primary: "#112233" } as never, radius: "soft" as const }], activeId: "light", hash: "h" }
const HOME = screenPath({ id: "home", presentation: "tab" })
const PROFILE = screenPath({ id: "profile", presentation: "tab" })

const doc: AppDoc = { v: 2, screens: [], backend: { provider: "local" }, manifest, themes }
const exportedFiles = { [HOME]: "home", [PROFILE]: "profile", "components/Card.tsx": "card", "package.json": "{}", "app/_layout.tsx": "layout" }
const metaText = tendrilMetaFile(doc, exportedFiles, "Habit Tracker")!
const blobs: Record<string, Buffer> = { meta: Buffer.from(metaText), home: Buffer.from("edited home"), profile: Buffer.from("profile"), card: Buffer.from("card") }

const node = (path: string, sha: string, size = 10) => ({ path, type: "blob" as const, sha, size })
const tree = [node(".tendril/project.json", "meta", metaText.length), node(HOME, "home"), node(PROFILE, "profile"), node("components/Card.tsx", "card"), node("package.json", "pkg")]

beforeEach(() => {
  for (const fn of Object.values(m)) if (typeof fn === "function") fn.mockReset()
  m.inserted.length = 0
  m.deleted = 0
  m.getAccess.mockResolvedValue({ token: "gh" })
  m.getRepo.mockResolvedValue({ default_branch: "main", html_url: "https://github.com/o/r" })
  m.getRef.mockResolvedValue({ ref: "refs/heads/main", object: { sha: "headsha1234", type: "commit" } })
  m.getCommit.mockResolvedValue({ sha: "headsha1234", tree: { sha: "t" } })
  m.getTreeRecursive.mockResolvedValue(tree)
  m.getBlob.mockImplementation(async (_t: string, _o: string, _r: string, sha: string) => blobs[sha] ?? Buffer.from(""))
  m.verifyChange.mockImplementation(async (ws: { files: Record<string, string> }, cs: { files: { path: string; content: string }[] }) => ({
    ok: true,
    ws: { files: { ...ws.files, ...Object.fromEntries(cs.files.map((f) => [f.path, f.content])) }, manifest },
  }))
  m.commitSnapshot.mockResolvedValue({ version: 1 })
})

describe("parseRepo", () => {
  it("reads owner/name, a github.com URL, and a .git URL", () => {
    expect(parseRepo("octocat/my-app")).toEqual({ owner: "octocat", name: "my-app" })
    expect(parseRepo(" https://github.com/octocat/my.app.git/ ")).toEqual({ owner: "octocat", name: "my.app" })
  })

  it("refuses anything else", () => {
    for (const bad of ["", "octocat", "a/b/c", "a b/c", 5, undefined]) expect(() => parseRepo(bad), String(bad)).toThrow(/owner\/name/)
  })
})

describe("importFromGithub", () => {
  const run = (body: { repo?: unknown; branch?: unknown } = { repo: "o/r" }) => importFromGithub("u1", body)

  it("creates a project from the project file plus the repo's own app files, linked to the repo", async () => {
    const { projectId } = await run()

    const project = m.inserted.find((i) => i.table === projects)!.values
    expect(project).toMatchObject({ id: projectId, userId: "u1", name: "Habit Tracker", engine: "verified", screensCount: 2, themeColor: "#112233", prompt: "Imported from o/r" })

    const [, committed, opts] = m.commitSnapshot.mock.calls[0]
    expect(opts).toEqual({ author: "u1", intent: "Imported from GitHub @ headsha" })
    // The screen comes from the repo (including its edit); layouts and config from the project file.
    expect(committed.screens.find((s: { id: string }) => s.id === "home").code).toBe("edited home")
    expect(committed.files["components/Card.tsx"]).toBe("card")
    expect(committed.files["app/_layout.tsx"]).toBe("layout")
    expect(committed.files["package.json"]).toBe("{}")
    expect(committed.manifest).toEqual(manifest)

    expect(m.inserted.find((i) => i.table === projectGithubLinks)!.values).toEqual({ projectId, userId: "u1", repoOwner: "o", repoName: "r", lastBranch: "main", lastCommitSha: "headsha1234" })
  })

  it("imports the branch it is asked for", async () => {
    await run({ repo: "o/r", branch: "dev" })
    expect(m.getRef).toHaveBeenCalledWith("gh", "o", "r", "heads/dev")
  })

  it("refuses a repo that isn't there, a branch that isn't there, and a missing connection", async () => {
    m.getAccess.mockResolvedValueOnce(null)
    await expect(run()).rejects.toMatchObject({ code: "not_connected" })
    m.getRepo.mockRejectedValueOnce(new GithubApiError("Not Found", 404))
    await expect(run()).rejects.toMatchObject({ status: 404, code: "repo_not_found" })
    m.getRef.mockResolvedValueOnce(null)
    await expect(run()).rejects.toMatchObject({ code: "branch_missing" })
  })

  it("says so when the repo wasn't exported by Tendril", async () => {
    m.getTreeRecursive.mockResolvedValue(tree.filter((n) => n.path !== ".tendril/project.json"))
    await expect(run()).rejects.toMatchObject({ status: 422, code: "not_tendril_repo" })
    expect(m.inserted).toEqual([])
  })

  it("refuses an unreadable project file, and an app that was connected to a backend", async () => {
    blobs.meta = Buffer.from("{")
    await expect(run()).rejects.toMatchObject({ code: "invalid_project_file" })
    blobs.meta = Buffer.from(tendrilMetaFile({ ...doc, backend: { provider: "supabase", projectRef: "r" } }, exportedFiles, "A")!)
    await expect(run()).rejects.toMatchObject({ code: "unsupported_backend" })
    blobs.meta = Buffer.from(metaText)
  })

  it("refuses a repo missing a screen the manifest lists, and binary app files", async () => {
    m.getTreeRecursive.mockResolvedValue(tree.filter((n) => n.path !== PROFILE))
    await expect(run()).rejects.toMatchObject({ code: "import_rejected", message: expect.stringContaining(PROFILE) })

    m.getTreeRecursive.mockResolvedValue(tree)
    blobs.card = Buffer.from([1, 0, 2])
    await expect(run()).rejects.toMatchObject({ code: "import_rejected", message: expect.stringContaining("binary") })
    blobs.card = Buffer.from("card")
    expect(m.inserted).toEqual([])
  })

  it("creates nothing when the code fails the checks", async () => {
    m.verifyChange.mockResolvedValue({ ok: false, results: [] })
    await expect(run()).rejects.toMatchObject({ status: 422, code: "import_rejected", message: expect.stringContaining("TS2322") })
    expect(m.inserted).toEqual([])
    expect(m.commitSnapshot).not.toHaveBeenCalled()
  })

  it("removes the project when saving its first version fails", async () => {
    m.commitSnapshot.mockRejectedValue(new Error("db down"))
    await expect(run()).rejects.toThrow("db down")
    expect(m.deleted).toBe(1)
    expect(m.inserted.some((i) => i.table === projectGithubLinks)).toBe(false)
  })
})
