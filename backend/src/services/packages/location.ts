// Where added packages are cached, shared by every project. Kept apart from the installer so the type checker's worker
// can read it without loading npm or esbuild. PACKAGES_ROOT moves it (a server whose project folder is read-only).

import fs from "node:fs"
import path from "node:path"

import { addedImports, type PackageRuntime } from "@app/shared/app-project/prune"
import type { ProjectFiles } from "@app/shared/app-project/project"
import { packageKey } from "./spec"

/** Next to the device exports (device/export.ts DEVICE_ROOT): the backend runs from backend/, the cache lives at the repo root. */
export const packagesRoot = () => process.env.PACKAGES_ROOT ?? path.resolve(process.cwd(), "..", ".device", "_pkgs")

export const cacheDirOf = (name: string, version: string, root = packagesRoot()) => path.join(root, packageKey(name, version))

export type AddedPackage = {
  name: string
  version: string
  /** Where its native code runs: none needed, Expo Go's own copy, or only a store build (the previews use a stand-in). */
  runtime: PackageRuntime
  /** Catalog packages its bundle leaves to the app (react-native-svg for a QR code library); the app lists them too. */
  requires?: string[]
}

export const metaFile = (dir: string) => path.join(dir, "added.json")

export function readMeta(dir: string): AddedPackage | null {
  try {
    const meta = JSON.parse(fs.readFileSync(metaFile(dir), "utf8")) as Partial<AddedPackage>
    // An install from before packages had a runtime is added again.
    return meta.runtime ? (meta as AddedPackage) : null
  } catch {
    return null
  }
}

/** The added packages the project's code imports whose native code no preview app has, so only a store build runs them. */
export function storeOnlyPackages(files: ProjectFiles, root = packagesRoot()): string[] {
  const native = new Set<string>()
  for (const { name, version } of addedImports(files)) if (readMeta(cacheDirOf(name, version, root))?.runtime === "store") native.add(name)
  return [...native]
}

const slash = (p: string) => p.replace(/\\/g, "/")

/**
 * What the type checker needs to resolve an added package: `paths` entries (the package's own folder first, then its
 * @types, so a package that ships no types still finds DefinitelyTyped's) and the declaration file of a typeless one.
 */
export function typeLookup(packages: Record<string, string>, root = packagesRoot()): { paths: Record<string, string[]>; stubs: string[] } {
  const paths: Record<string, string[]> = {}
  const stubs: string[] = []
  for (const [name, version] of Object.entries(packages)) {
    const dir = cacheDirOf(name, version, root)
    const modules = slash(path.join(dir, "node_modules"))
    const types = `${modules}/@types/${name.replace(/^@/, "").replace("/", "__")}`
    paths[name] = [`${modules}/${name}`, types]
    paths[`${name}/*`] = [`${modules}/${name}/*`, `${types}/*`]
    const stub = path.join(dir, "stubs.d.ts")
    if (fs.existsSync(stub)) stubs.push(slash(stub))
  }
  return { paths, stubs }
}
