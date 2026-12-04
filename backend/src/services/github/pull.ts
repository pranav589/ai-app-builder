import { and, eq } from "drizzle-orm"
import { db, projectGithubLinks, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import type { GithubPullResult } from "@app/shared/api-types"
import type { FileChange } from "@app/shared/verify/types"
import { activeRun } from "../agent/run-store"
import { refreshDeviceBuild } from "../device/device.service"
import { commitSnapshot } from "../versions/store"
import { formatDiagnostics, verifyChange } from "../verify/pipeline"
import { docFromWorkspace, workspaceFromDoc } from "../verify/workspace"
import { getBlob, getCommit, getRef, getTreeRecursive, GithubApiError } from "./api"
import { getAccess, markRevoked } from "./connect"
import { diffTrees, isMachineManaged, isPullable } from "./sync-rules"

// Brings changes made on the linked repo back into the project, as a new version. Only the app's source files come
// across (screens, components, hooks, lib, stores), and only when they pass the same checks as an AI edit: a pull
// can't bring in code the builder would have refused.

const MAX_FILES = 50
const MAX_FILE_BYTES = 200_000

const refuse = (status: number, code: string, message: string) => Object.assign(new Error(message), { status, code })

export async function pullFromGithub(userId: string, projectId: string): Promise<GithubPullResult> {
  const access = await getAccess(userId)
  if (!access) throw refuse(409, "not_connected", "GitHub account not connected.")

  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) throw refuse(404, "not_found", "Project not found.")

  const [link] = await db
    .select()
    .from(projectGithubLinks)
    .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
    .limit(1)
  if (!link) throw refuse(409, "not_linked", "This project isn't linked to a GitHub repository. Push it first.")
  if (!link.lastCommitSha) throw refuse(409, "no_baseline", "Push to GitHub first, so Tendril knows what the repository started from.")
  if (await activeRun(projectId)) throw refuse(409, "run_active", "The agent is working on this project right now. Wait for it to finish, then pull.")

  const { token } = access
  const { repoOwner: owner, repoName: repo, lastCommitSha } = link
  let head: string
  let headTree
  let baseTree
  try {
    const ref = await getRef(token, owner, repo, `heads/${link.lastBranch}`)
    if (!ref) throw refuse(409, "branch_missing", `The branch ${link.lastBranch} no longer exists on GitHub.`)
    head = ref.object.sha
    if (head === lastCommitSha) return { status: "up_to_date" }
    headTree = await getTreeRecursive(token, owner, repo, (await getCommit(token, owner, repo, head)).tree.sha)
    try {
      baseTree = await getTreeRecursive(token, owner, repo, (await getCommit(token, owner, repo, lastCommitSha)).tree.sha)
    } catch (err) {
      if (err instanceof GithubApiError && (err.status === 404 || err.status === 422)) {
        throw refuse(409, "history_changed", "Tendril's last push is no longer in the repository (its history was rewritten), so what changed can't be told. Push from Tendril to overwrite it.")
      }
      throw err
    }
  } catch (err) {
    if (err instanceof GithubApiError && (err.status === 401 || err.code === "auth_expired")) {
      await markRevoked(userId)
      throw refuse(401, "auth_expired", "GitHub authorization has expired. Please reconnect GitHub.")
    }
    throw err
  }

  const changes = diffTrees(baseTree, headTree)
  const pulled = changes.filter((c) => isPullable(c.path))
  const skipped = changes.filter((c) => !isPullable(c.path) && !isMachineManaged(c.path)).map((c) => c.path)
  const advance = () =>
    db.update(projectGithubLinks).set({ lastCommitSha: head, updatedAt: new Date() }).where(eq(projectGithubLinks.projectId, projectId))

  if (!pulled.length) {
    await advance()
    return { status: "no_app_changes", skipped }
  }
  if (pulled.length > MAX_FILES) throw refuse(413, "too_many_changes", `${pulled.length} app files changed on GitHub; Tendril pulls up to ${MAX_FILES} at a time.`)

  const files = await Promise.all(
    pulled.map(async (c): Promise<FileChange> => {
      if (c.kind === "removed") return { path: c.path, op: "delete" }
      const bytes = await getBlob(token, owner, repo, c.sha!)
      if (bytes.length > MAX_FILE_BYTES || bytes.includes(0)) throw refuse(422, "pull_rejected", `${c.path} is a binary or very large file, which Tendril can't pull.`)
      return { path: c.path, op: "write", content: bytes.toString("utf8") }
    })
  )

  const doc = readAppDoc(project.previewScreens)
  const intent = `Pulled from GitHub @ ${head.slice(0, 7)}`
  const verdict = await verifyChange(workspaceFromDoc(doc), { intent, manifestPatch: [], files }, projectId)
  if (!verdict.ok) throw refuse(422, "pull_rejected", `The changes on GitHub didn't pass Tendril's checks, so nothing was pulled.\n${formatDiagnostics(verdict)}`)

  const { version } = await commitSnapshot(projectId, docFromWorkspace(doc, verdict.ws!), { author: userId, intent })
  await advance()
  refreshDeviceBuild(projectId)
  return { status: "pulled", version, changed: pulled.map((c) => c.path), skipped }
}
