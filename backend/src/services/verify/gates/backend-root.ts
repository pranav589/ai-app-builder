import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

// Gates read files that live beside the source tree (vendor/type-bundle, the frontend's
// preview runtime). esbuild bundles everything into backend/dist/index.js, so a fixed
// "../../.." from the source file points somewhere else in production; finding the
// package root works from both layouts.
function findBackendRoot(): string {
  let dir = path.dirname(fileURLToPath(import.meta.url))
  for (;;) {
    const pkg = path.join(dir, "package.json")
    if (existsSync(pkg) && JSON.parse(readFileSync(pkg, "utf8")).name === "backend") return dir
    const parent = path.dirname(dir)
    if (parent === dir) throw new Error("backend package root not found")
    dir = parent
  }
}

export const BACKEND_ROOT = findBackendRoot()
