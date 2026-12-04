import { isAppOwned } from "@app/shared/verify/ownership"
import type { TreeNode } from "./api"

// Who owns what in a linked repository. Tendril writes the app's source and its generated config; the creator may
// add their own files beside them (a CI workflow, docs) and the build workflow commits package.json and its lockfile.
// A push touches only what Tendril owns, and anything else changing on the repo is not a conflict.

export type RemoteChange = { path: string; kind: "added" | "modified" | "removed"; sha: string | null }

const blobs = (tree: TreeNode[]) => new Map(tree.filter((n) => n.type === "blob").map((n) => [n.path, n.sha]))

/** What changed between two listings of one repository, by file. */
export function diffTrees(before: TreeNode[], after: TreeNode[]): RemoteChange[] {
  const was = blobs(before)
  const now = blobs(after)
  const changes: RemoteChange[] = []
  for (const [path, sha] of now) {
    if (!was.has(path)) changes.push({ path, kind: "added", sha })
    else if (was.get(path) !== sha) changes.push({ path, kind: "modified", sha })
  }
  for (const path of was.keys()) if (!now.has(path)) changes.push({ path, kind: "removed", sha: null })
  return changes
}

/** Changed by CI or the creator's tooling, not by editing the app: never a conflict, never pulled. */
export const isMachineManaged = (path: string) => path === "package.json" || path === "package-lock.json" || path.startsWith(".github/")

/**
 * Remote changes a push would overwrite or delete: files it writes, and app source it would delete. Changes to
 * package.json, its lockfile and `.github/` are left out (the build workflow commits them itself).
 */
export function conflictingChanges(changes: RemoteChange[], pushedPaths: Set<string>): RemoteChange[] {
  return changes.filter((c) => !isMachineManaged(c.path) && (pushedPaths.has(c.path) || isAppOwned(c.path)))
}

/** Tendril-owned app source on the repo that the app no longer has (a deleted screen): the push removes it. */
export function staleOwnedPaths(remote: TreeNode[], pushedPaths: Set<string>): string[] {
  return remote.filter((n) => n.type === "blob" && isAppOwned(n.path) && !pushedPaths.has(n.path)).map((n) => n.path)
}

/** What a pull takes from the repo: the app's source files. Config, kit and theme stay Tendril's. */
export const isPullable = (path: string) => isAppOwned(path)
