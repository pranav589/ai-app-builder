import { describe, expect, it } from "vitest"
import { conflictingChanges, diffTrees, isMachineManaged, isPullable, staleOwnedPaths } from "../sync-rules"

const blob = (path: string, sha: string) => ({ path, type: "blob" as const, sha })

describe("diffTrees", () => {
  it("reports added, modified and removed files, ignoring folders and unchanged files", () => {
    const before = [blob("a.ts", "1"), blob("b.ts", "2"), blob("c.ts", "3"), { path: "app", type: "tree" as const, sha: "t" }]
    const after = [blob("a.ts", "1"), blob("b.ts", "9"), blob("d.ts", "4"), { path: "app", type: "tree" as const, sha: "t2" }]
    expect(diffTrees(before, after)).toEqual([
      { path: "b.ts", kind: "modified", sha: "9" },
      { path: "d.ts", kind: "added", sha: "4" },
      { path: "c.ts", kind: "removed", sha: null },
    ])
  })
})

describe("conflictingChanges", () => {
  const change = (path: string) => ({ path, kind: "modified" as const, sha: "x" })
  const pushed = new Set(["app/index.tsx", "theme/themes.json", "package.json"])

  it("counts edits to app source and to files the push writes", () => {
    const edits = ["app/index.tsx", "app/extra.tsx", "components/Card.tsx", "theme/themes.json"]
    expect(conflictingChanges(edits.map(change), pushed).map((c) => c.path)).toEqual(edits)
  })

  it("ignores the creator's own files and what the build workflow commits", () => {
    const others = ["docs/notes.md", "LICENSE", ".github/workflows/ci.yml", "package.json", "package-lock.json"]
    expect(conflictingChanges(others.map(change), pushed)).toEqual([])
  })
})

describe("staleOwnedPaths", () => {
  it("lists app source the push no longer has, not config, kit or the creator's files", () => {
    const remote = [blob("app/old.tsx", "1"), blob("app/index.tsx", "2"), blob("kit/Button.tsx", "3"), blob("docs/a.md", "4"), blob("app/_layout.tsx", "5")]
    expect(staleOwnedPaths(remote, new Set(["app/index.tsx"]))).toEqual(["app/old.tsx"])
  })
})

describe("what a pull takes", () => {
  it("is app source only", () => {
    expect(["app/home.tsx", "components/Card.tsx", "hooks/useX.ts", "lib/util.ts", "stores/cart.ts"].every(isPullable)).toBe(true)
    expect(["package.json", "kit/Button.tsx", "theme/themes.json", "app/_layout.tsx", "README.md"].some(isPullable)).toBe(false)
  })

  it("treats package.json, the lockfile and workflows as machine-managed", () => {
    expect(["package.json", "package-lock.json", ".github/workflows/eas-build.yml"].every(isMachineManaged)).toBe(true)
    expect(isMachineManaged("app/index.tsx")).toBe(false)
  })
})
