// A phone's Metro resolves a project's imports in the shared install every project links to (device/export.ts), so a
// newly released package has to be in it, or its import would fall back to the stand-in even in the new Tendril app.

import fs from "node:fs"
import path from "node:path"

import type { ReleasedPackages } from "@app/shared/app-project/native-catalog"
import { SDK_DEPS_DIR, sharedDepsPackageJson } from "@/lib/device/export"
import { runNpm } from "@/lib/packages/npm"

const INSTALL_TIMEOUT_MS = 5 * 60 * 1000

/** Installs `packages` without touching package.json: the install is compared with it on every export, so it must not name them until they are there. */
export async function installReleased(packages: ReleasedPackages, dir = SDK_DEPS_DIR): Promise<void> {
  // A server that never ran `npm run device:deps` has no shared install to add to; running it later picks the packages up.
  if (!fs.existsSync(path.join(dir, "package.json"))) return
  const specs = Object.entries(packages).map(([name, { version }]) => `${name}@${version}`)
  if (specs.length) await runNpm(["install", "--no-save", "--ignore-scripts", ...specs], { cwd: dir, timeoutMs: INSTALL_TIMEOUT_MS })
}

/** Called once the released packages are in the in-memory catalog: from here an export expects them in package.json. */
export function recordInstalled(dir = SDK_DEPS_DIR): void {
  if (fs.existsSync(path.join(dir, "package.json"))) fs.writeFileSync(path.join(dir, "package.json"), sharedDepsPackageJson())
}
