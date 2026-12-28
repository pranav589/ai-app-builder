// Adds an npm package a project asked for beyond ALLOWED_PACKAGES: resolves an exact version, installs it into a cache
// shared by every project (never into the app itself), checks it, and gives it types. Nothing of the package runs here:
// npm gets --ignore-scripts, and the code is only bundled (bundle.ts), never imported.

import fs from "node:fs"
import path from "node:path"

import { ALLOWED_PACKAGES, PACKAGE_FILES_DIR, packageModuleKey } from "@app/shared/app-project/project"
import type { FileMap, Workspace } from "@app/shared/verify/types"
import { EXPO_GO_PACKAGES, WEB_PACKAGES } from "@app/shared/app-project/native-catalog"
import { addedImports, OPTIONAL_PACKAGE_VERSIONS, runtimeOf } from "@app/shared/app-project/prune"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { bundleSpecifier } from "./bundle"
import { guardedLoader, NATIVE_STUB } from "./native-stub"
import { folderSize, nativePackages, shipsTypes, stubDeclaration, typesPackageName } from "./inspect"
import { cacheDirOf, metaFile, packagesRoot, readMeta, type AddedPackage } from "./location"
import { installPackages, resolveVersion } from "./npm"
import { parsePackageRequest } from "./spec"

const MAX_INSTALL_BYTES = 40 * 1024 * 1024

export type AddResult = { added: AddedPackage } | { error: string }

/** Every app already has it (or gets it the moment it imports it): there is nothing to add. */
export const isBuiltIn = (name: string) => ALLOWED_PACKAGES.includes(name) || name in OPTIONAL_PACKAGE_VERSIONS

/** Types for a package that ships none: DefinitelyTyped's when it has them, otherwise an empty declaration (strict mode rejects a typeless import). */
async function ensureTypes(dir: string, name: string): Promise<void> {
  if (shipsTypes(path.join(dir, "node_modules", name))) return
  try {
    await installPackages(dir, [typesPackageName(name)])
  } catch {
    fs.writeFileSync(path.join(dir, "stubs.d.ts"), stubDeclaration(name))
  }
}

/** `request` is "date-fns", "date-fns@4" ...; `root` is where installs are cached (tests pass a temp folder). */
export async function addPackage(request: string, root = packagesRoot()): Promise<AddResult> {
  const parsed = parsePackageRequest(request)
  if ("error" in parsed) return parsed
  const { name, range } = parsed
  if (isBuiltIn(name)) return { error: `"${name}" is already built in: import it directly.` }

  fs.mkdirSync(root, { recursive: true })
  // Expo Go and the Tendril app each have one version of their own packages, so that's the one a project gets, whatever it asked for.
  const version = await resolveVersion(name, EXPO_GO_PACKAGES[name] ?? releasedPackages()[name]?.version ?? range, root)
  if (!version) return { error: `"${name}" ${range === "latest" ? "" : `${range} `}was not found on npm.` }

  return installVersion(name, version, root)
}

const installing = new Map<string, Promise<AddResult>>()

/** Installs one exact version into the cache (once, however many ask at the same time), unless it is already there. */
function installVersion(name: string, version: string, root: string): Promise<AddResult> {
  const dir = cacheDirOf(name, version, root)
  const cached = readMeta(dir)
  if (cached) return Promise.resolve({ added: cached })
  const running = installing.get(dir)
  if (running) return running
  const job = install(name, version, dir).finally(() => installing.delete(dir))
  installing.set(dir, job)
  return job
}

async function install(name: string, version: string, dir: string): Promise<AddResult> {
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  try {
    fs.writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "package-cache", private: true }))
    await installPackages(dir, [`${name}@${version}`])
    if (folderSize(dir) > MAX_INSTALL_BYTES) throw new Error(`${name} is larger than ${MAX_INSTALL_BYTES / 1024 / 1024} MB.`)
    const runtime = runtimeOf(name, nativePackages(dir), releasedPackages())
    // The preview and a phone's Metro load a bundle, so a pure-JS package that can't be bundled can't be previewed either.
    const requires = runtime === "js" ? (await bundleSpecifier(name, dir)).requires : []
    await ensureTypes(dir, name)
    const added: AddedPackage = { name, version, runtime, ...(requires.length && { requires }) }
    fs.writeFileSync(metaFile(dir), JSON.stringify(added))
    return { added }
  } catch (e) {
    fs.rmSync(dir, { recursive: true, force: true })
    // Two lines: a failed bundle names its first problem on the second, and lists every other after it, which means nothing in a chat.
    return { error: `Could not add ${name}: ${(e instanceof Error ? e.message : String(e)).split("\n").slice(0, 2).join(" ")}` }
  }
}

/**
 * A package the app lists (AppDoc.packages) but this server's cache lacks (a fresh server, a cleared cache, an entry from an
 * older format) is installed again at the same version, so the app keeps working. Null when that fails.
 */
export async function restorePackage(name: string, version: string, root = packagesRoot()): Promise<AddedPackage | null> {
  const meta = readMeta(cacheDirOf(name, version, root))
  if (meta) return meta
  const result = await installVersion(name, version, root)
  return "added" in result ? result.added : null
}

export const restorePackages = (packages: Record<string, string> = {}) => Promise.all(Object.entries(packages).map(([name, version]) => restorePackage(name, version)))

/**
 * `files` plus a CommonJS bundle per added package import, at `_packages/<specifier>.js`, where a phone preview's Metro
 * resolves it (shared/app-project/scaffold.ts). A package Expo Go carries gets the guarded real module; one with native
 * code no preview app has gets the stand-in. Store builds don't come through here, so they get the real package from package.json.
 */
export async function withPackageFiles(files: FileMap): Promise<FileMap> {
  const out = { ...files }
  for (const { spec, name, version } of addedImports(files)) {
    const code = await phoneModule(name, version, spec)
    if (code) out[`${PACKAGE_FILES_DIR}/${spec}.js`] = code
  }
  return out
}

/** `ws` with the bundles of the added packages its files import, for the render gates (their sandbox can't read the cache itself). */
export async function withPackageModules(ws: Workspace): Promise<Workspace> {
  const entries = await Promise.all(
    addedImports(ws.files, ws.packages).map(async ({ spec, name, version }) => [packageModuleKey(spec), await previewModule(name, version, spec)] as const)
  )
  const packageModules = Object.fromEntries(entries.filter((e): e is readonly [string, string] => e[1] !== null))
  return Object.keys(packageModules).length ? { ...ws, packageModules } : ws
}

/**
 * What the web preview and the render check run for one import: the bundle; for a catalog package with a web build
 * (WEB_PACKAGES) that build; for any other native package a stand-in (the browser has no native code).
 */
export async function previewModule(name: string, version: string, spec: string): Promise<string | null> {
  const meta = await restorePackage(name, version)
  if (!meta) return null
  if (meta.runtime === "js") return previewBundle(name, version, spec)
  const web = meta.runtime === "expo-go" && WEB_PACKAGES.includes(name) ? await previewBundle(name, version, spec, true) : null
  return web ?? NATIVE_STUB
}

/** What a phone's Metro loads for one import: the bundle, the real module with a fallback, or the stand-in. */
async function phoneModule(name: string, version: string, spec: string): Promise<string | null> {
  const meta = await restorePackage(name, version)
  if (!meta) return null
  if (meta.runtime === "js") return previewBundle(name, version, spec)
  return meta.runtime === "expo-go" || meta.runtime === "tendril" ? guardedLoader(spec) : NATIVE_STUB
}

const bundles = new Map<string, string>()
const MAX_BUNDLES = 200

/** The bundle for one import of an added package ("date-fns/format"), or null when it isn't a cached pure-JS package. */
export async function previewBundle(name: string, version: string, spec: string, web = false, root = packagesRoot()): Promise<string | null> {
  const dir = cacheDirOf(name, version, root)
  const meta = readMeta(dir)
  if (!meta || (meta.runtime !== "js" && !web)) return null
  const key = `${dir}|${spec}|${web}`
  const hit = bundles.get(key)
  if (hit) return hit
  const code = await bundleSpecifier(spec, dir, web).then((b) => b.code, () => null)
  if (code === null) return null
  if (bundles.size >= MAX_BUNDLES) bundles.delete(bundles.keys().next().value!)
  bundles.set(key, code)
  return code
}
