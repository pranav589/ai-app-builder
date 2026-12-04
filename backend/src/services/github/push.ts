import type { FileMap } from "@app/shared/verify/types"
import type { BinaryMap } from "../app-project/zip-export"
import {
  createBlob,
  createCommit,
  createRef,
  createRepo,
  createTree,
  getCommit,
  getRef,
  getTreeRecursive,
  GithubApiError,
  initEmptyRepo,
  updateRef,
  type TreeEntry,
  type TreeNode,
} from "./api"
import { conflictingChanges, diffTrees, staleOwnedPaths } from "./sync-rules"

export type PushStep = "resolving-repo" | "reading-branch" | "building-tree" | "committing" | "updating-branch"

export type PushTarget =
  | { kind: "create"; name: string; private: boolean }
  | { kind: "existing"; owner: string; name: string }

export type PushBranch =
  | { mode: "existing" }
  | { mode: "new"; name: string }

export type PushOptions = {
  target: PushTarget
  branch: PushBranch
  message: string
  files: FileMap
  binaries?: BinaryMap
  linked?: { repoOwner: string; repoName: string; lastBranch: string; lastCommitSha?: string | null } | null
  /** Push even though the repo has edits to Tendril's files that Tendril hasn't pulled. */
  overwrite?: boolean
  onProgress?: (step: PushStep) => void
}

/** The repo has changes to files a push would overwrite or delete; pulling them in (or overwriting) is the creator's call. */
export class RemoteDivergedError extends Error {
  readonly status = 409
  readonly code = "remote_diverged"
  constructor(readonly files: string[]) {
    super(
      files.length
        ? `The repository has changes that aren't in Tendril yet: ${files.slice(0, 5).join(", ")}${files.length > 5 ? ` and ${files.length - 5} more` : ""}. Pull them in, or overwrite them.`
        : "The repository's history changed since Tendril last pushed to it. Pull from it, or overwrite it."
    )
  }
}

/** Throws when the repo's files changed since `lastCommitSha` in a way a push would clobber. */
async function assertNoRemoteEdits(token: string, owner: string, repo: string, lastCommitSha: string, head: TreeNode[], pushed: Set<string>) {
  let before: TreeNode[]
  try {
    before = await getTreeRecursive(token, owner, repo, (await getCommit(token, owner, repo, lastCommitSha)).tree.sha)
  } catch (err) {
    // Tendril's last commit is gone (a force-push or rewritten history), so what changed can't be known.
    if (err instanceof GithubApiError && (err.status === 404 || err.status === 422)) throw new RemoteDivergedError([])
    throw err
  }
  const conflicts = conflictingChanges(diffTrees(before, head), pushed)
  if (conflicts.length) throw new RemoteDivergedError(conflicts.map((c) => c.path))
}

export type PushResult = {
  owner: string
  name: string
  branch: string
  commitSha: string
  htmlUrl: string
}

export function buildTreeEntries(files: FileMap): TreeEntry[] {
  return Object.entries(files).map(([path, content]) => ({
    path,
    mode: "100644",
    type: "blob",
    content,
  }))
}

export function defaultCommitMessage(fileCount: number, projectName: string, isFirstPush: boolean): string {
  const countStr = fileCount === 1 ? "1 file" : `${fileCount} files`
  return isFirstPush ? `Export ${projectName}: ${countStr}` : `Update ${projectName}: ${countStr}`
}

export async function pushProject(token: string, opts: PushOptions): Promise<PushResult> {
  const { target, branch, message, binaries = {}, linked, onProgress } = opts

  // 1. resolving-repo
  onProgress?.("resolving-repo")
  let owner: string
  let repoName: string
  let defaultBranch = "main"
  if (target.kind === "create") {
    const created = await createRepo(token, { name: target.name, private: target.private })
    owner = created.owner.login
    repoName = created.name
    if (created.default_branch) defaultBranch = created.default_branch
  } else {
    owner = target.owner
    repoName = target.name
  }

  let targetBranch: string
  let baseBranch: string
  let isNewBranch: boolean

  if (branch.mode === "new") {
    targetBranch = branch.name
    baseBranch = linked?.lastBranch || defaultBranch
    isNewBranch = true
  } else {
    targetBranch = linked?.lastBranch || defaultBranch
    baseBranch = targetBranch
    isNewBranch = false
  }

  // 2. reading-branch
  onProgress?.("reading-branch")
  let parentCommitSha: string | null = null
  let existingRefExists = false

  if (isNewBranch) {
    const existingTargetRef = await getRef(token, owner, repoName, `heads/${targetBranch}`)
    if (existingTargetRef) {
      parentCommitSha = existingTargetRef.object.sha
      existingRefExists = true
    } else {
      const baseRef = await getRef(token, owner, repoName, `heads/${baseBranch}`)
      if (baseRef) {
        parentCommitSha = baseRef.object.sha
      }
    }
  } else {
    const ref = await getRef(token, owner, repoName, `heads/${targetBranch}`)
    if (ref) {
      parentCommitSha = ref.object.sha
      existingRefExists = true
    }
  }

  // The branch's current files: the push builds on them, so what Tendril doesn't own (the creator's workflows, docs)
  // survives, and checks whether the repo changed since Tendril last pushed.
  let base: { treeSha: string; tree: TreeNode[] } | null = null
  if (parentCommitSha) {
    const treeSha = (await getCommit(token, owner, repoName, parentCommitSha)).tree.sha
    base = { treeSha, tree: await getTreeRecursive(token, owner, repoName, treeSha) }
  }
  // A README already on the repo is the creator's (or an earlier edit of it): only the first push writes one.
  const files = base?.tree.some((n) => n.path === "README.md") ? Object.fromEntries(Object.entries(opts.files).filter(([p]) => p !== "README.md")) : opts.files
  const pushed = new Set([...Object.keys(files), ...Object.keys(binaries)])
  if (base && !opts.overwrite && !isNewBranch && linked?.lastCommitSha && linked.lastCommitSha !== parentCommitSha) {
    await assertNoRemoteEdits(token, owner, repoName, linked.lastCommitSha, base.tree, pushed)
  }

  // 3. building-tree
  onProgress?.("building-tree")
  const makeTree = async () => {
    const blobs = await Promise.all(
      Object.entries(binaries).map(async ([path, bytes]): Promise<TreeEntry> => ({ path, mode: "100644", type: "blob", sha: (await createBlob(token, owner, repoName, bytes)).sha }))
    )
    // App source the app no longer has (a deleted screen) goes too, so the repo doesn't keep dead files.
    const removals = base ? staleOwnedPaths(base.tree, pushed).map((path): TreeEntry => ({ path, mode: "100644", type: "blob", sha: null })) : []
    return createTree(token, owner, repoName, [...buildTreeEntries(files), ...blobs, ...removals], base?.treeSha)
  }
  let tree: { sha: string }
  try {
    tree = await makeTree()
  } catch (err) {
    if (
      err instanceof GithubApiError &&
      (err.status === 409 || err.message.toLowerCase().includes("git repository is empty"))
    ) {
      // Empty repositories cannot create a tree in GitHub's Git Data API without a baseline commit.
      // Initialize with a root commit via the Contents API, then retry createTree.
      const init = await initEmptyRepo(token, owner, repoName, targetBranch)
      parentCommitSha = init.commitSha
      existingRefExists = true
      tree = await makeTree()
    } else {
      throw err
    }
  }

  // 4. committing
  onProgress?.("committing")
  const parents = parentCommitSha ? [parentCommitSha] : []
  const commit = await createCommit(token, owner, repoName, {
    message,
    tree: tree.sha,
    parents,
  })

  // 5. updating-branch
  onProgress?.("updating-branch")
  if (existingRefExists) {
    try {
      await updateRef(token, owner, repoName, `heads/${targetBranch}`, commit.sha, false)
    } catch {
      await createRef(token, owner, repoName, targetBranch, commit.sha)
    }
  } else {
    await createRef(token, owner, repoName, targetBranch, commit.sha)
  }

  const htmlUrl = commit.html_url || `https://github.com/${owner}/${repoName}/commit/${commit.sha}`

  return {
    owner,
    name: repoName,
    branch: targetBranch,
    commitSha: commit.sha,
    htmlUrl,
  }
}
