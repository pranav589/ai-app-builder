import { randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"
import { db, projectGithubLinks, projects } from "@/db"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { screenPath } from "@app/shared/app-project/project"
import { isAppOwned } from "@app/shared/verify/ownership"
import type { FileMap } from "@app/shared/verify/types"
import { platformKitUpdates } from "../app-project/platform-kits"
import { readTendrilMeta, TENDRIL_META_PATH, TendrilMetaError } from "../app-project/tendril-meta"
import { commitSnapshot } from "../versions/store"
import { formatDiagnostics, verifyChange } from "../verify/pipeline"
import { docFromWorkspace } from "../verify/workspace"
import { getBlob, getCommit, getRef, getRepo, getTreeRecursive, GithubApiError } from "./api"
import { getAccess } from "./connect"
import { guardGithub, refuse } from "./errors"

// Turns a repository Tendril exported back into a project. The repo's `.tendril/project.json` has what the builder
// works from (manifest, theme, data model, the files Tendril owns); the app's source comes from the repo's own files,
// so edits made on GitHub come along. The result is checked like any AI build before a project is created.
// Repos Tendril didn't export aren't supported yet: they have no manifest to start from.

const MAX_APP_FILES = 300
const MAX_FILE_BYTES = 200_000
const MAX_META_BYTES = 4_000_000
const REPO = /^([\w.-]+)\/([\w.-]+)$/

/** "owner/name", or a github.com URL for it. */
export function parseRepo(input: unknown): { owner: string; name: string } {
  const text = typeof input === "string" ? input.trim().replace(/^https?:\/\/github\.com\//i, "").replace(/\/+$/, "").replace(/\.git$/, "") : ""
  const m = REPO.exec(text)
  if (!m) throw refuse(400, "invalid_repo", "Enter the repository as owner/name, like octocat/my-app.")
  return { owner: m[1], name: m[2] }
}

const text = (bytes: Buffer) => bytes.toString("utf8")

export async function importFromGithub(userId: string, body: { repo?: unknown; branch?: unknown }): Promise<{ projectId: string }> {
  const { owner, name: repo } = parseRepo(body?.repo)
  const access = await getAccess(userId)
  if (!access) throw refuse(409, "not_connected", "GitHub account not connected.")
  const { token } = access

  const source = await guardGithub(userId, async () => {
    let info
    try {
      info = await getRepo(token, owner, repo)
    } catch (err) {
      if (err instanceof GithubApiError && err.status === 404) throw refuse(404, "repo_not_found", "We couldn't find that repository, or your GitHub account can't read it.")
      throw err
    }
    const branch = (typeof body?.branch === "string" && body.branch.trim()) || info.default_branch || "main"
    const ref = await getRef(token, owner, repo, `heads/${branch}`)
    if (!ref) throw refuse(404, "branch_missing", `The branch ${branch} doesn't exist in that repository.`)
    const head = ref.object.sha
    const tree = await getTreeRecursive(token, owner, repo, (await getCommit(token, owner, repo, head)).tree.sha)

    const metaNode = tree.find((n) => n.type === "blob" && n.path === TENDRIL_META_PATH)
    if (!metaNode) {
      throw refuse(422, "not_tendril_repo", "This repository wasn't exported by Tendril, so it can't be imported yet. For now, import works for repositories you pushed from Tendril.")
    }
    if ((metaNode.size ?? 0) > MAX_META_BYTES) throw refuse(422, "invalid_project_file", "The project file in this repository is too large.")

    const appNodes = tree.filter((n) => n.type === "blob" && isAppOwned(n.path))
    if (appNodes.length > MAX_APP_FILES) throw refuse(413, "too_many_files", `This app has ${appNodes.length} source files; Tendril imports up to ${MAX_APP_FILES}.`)
    for (const n of appNodes) {
      if ((n.size ?? 0) > MAX_FILE_BYTES) throw refuse(422, "import_rejected", `${n.path} is too large for Tendril to import.`)
    }
    const meta = text(await getBlob(token, owner, repo, metaNode.sha))
    const app = await Promise.all(appNodes.map(async (n) => [n.path, await getBlob(token, owner, repo, n.sha)] as const))
    return { branch, head, meta, app, htmlUrl: info.html_url }
  })

  let meta
  try {
    meta = readTendrilMeta(source.meta)
  } catch (err) {
    if (err instanceof TendrilMetaError) throw refuse(422, "invalid_project_file", err.message)
    throw err
  }
  if (meta.backend !== "local") {
    throw refuse(422, "unsupported_backend", "This app was connected to a backend, and importing connected apps isn't supported yet.")
  }

  const appFiles: FileMap = {}
  for (const [path, bytes] of source.app) {
    if (bytes.includes(0)) throw refuse(422, "import_rejected", `${path} is a binary file, which Tendril can't import as app code.`)
    appFiles[path] = text(bytes)
  }
  const missing = Object.entries(meta.manifest.screens)
    .map(([id, s]) => screenPath({ id, presentation: s.presentation }))
    .filter((path) => appFiles[path] === undefined)
  if (missing.length) throw refuse(422, "import_rejected", `The app's manifest lists screens whose files are missing from the repository: ${missing.slice(0, 5).join(", ")}.`)

  // The files Tendril owns come from the project file; the app's own come from the repo.
  const owned: FileMap = { ...meta.files }
  Object.assign(owned, platformKitUpdates(owned))
  const base: AppDoc = { v: 2, screens: [], backend: { provider: "local" }, manifest: meta.manifest, themes: meta.themes, data: meta.data, shellHash: meta.shellHash, componentsHash: meta.componentsHash }
  const intent = `Imported from GitHub @ ${source.head.slice(0, 7)}`

  const verdict = await verifyChange(
    { files: owned, manifest: meta.manifest, connected: false },
    { intent, manifestPatch: [], files: Object.entries(appFiles).map(([path, content]) => ({ path, op: "write" as const, content })) },
    undefined
  )
  if (!verdict.ok) throw refuse(422, "import_rejected", `This repository's code didn't pass Tendril's checks, so nothing was imported.\n${formatDiagnostics(verdict)}`)
  const doc = docFromWorkspace(base, verdict.ws!)

  const projectId = `proj-${Date.now()}-${randomBytes(3).toString("hex")}`
  const primary = meta.themes?.themes.find((t) => t.id === meta.themes?.activeId)?.colors?.primary
  await db.insert(projects).values({
    id: projectId,
    userId,
    name: meta.name,
    screensCount: Object.keys(meta.manifest.screens).length,
    status: "ready",
    ...(primary ? { themeColor: primary } : {}),
    prompt: `Imported from ${owner}/${repo}`,
    engine: "verified",
  })
  try {
    // The doc goes in through commitSnapshot so the project starts with a real version 1.
    await commitSnapshot(projectId, doc, { author: userId, intent })
    await db.insert(projectGithubLinks).values({ projectId, userId, repoOwner: owner, repoName: repo, lastBranch: source.branch, lastCommitSha: source.head })
  } catch (err) {
    await db.delete(projects).where(eq(projects.id, projectId)).catch(() => undefined)
    throw err
  }
  return { projectId }
}
