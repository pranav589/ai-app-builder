// Reads an installed package folder: does anything in it need native code, does it ship types.

import fs from "node:fs"
import path from "node:path"

const NATIVE_DIRS = ["ios", "android"]
const NATIVE_FILES = ["expo-module.config.json", "binding.gyp"]

const readJson = (file: string): Record<string, unknown> | null => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as Record<string, unknown>
  } catch {
    return null
  }
}

function hasNativeCode(dir: string): boolean {
  const entries = fs.readdirSync(dir, { withFileTypes: true })
  return entries.some((e) => (e.isDirectory() && NATIVE_DIRS.includes(e.name)) || (e.isFile() && (NATIVE_FILES.includes(e.name) || e.name.endsWith(".podspec"))))
}

/** Every package folder under `<root>/node_modules`, scoped ones included. */
function installedPackageDirs(root: string): string[] {
  const modules = path.join(root, "node_modules")
  if (!fs.existsSync(modules)) return []
  return fs.readdirSync(modules, { withFileTypes: true }).flatMap((e) => {
    if (!e.isDirectory() || e.name.startsWith(".")) return []
    const dir = path.join(modules, e.name)
    return e.name.startsWith("@") ? fs.readdirSync(dir, { withFileTypes: true }).filter((s) => s.isDirectory()).map((s) => path.join(dir, s.name)) : [dir]
  })
}

/** The packages (the one asked for and what it installed) that have native code, which only an app built with them can run. */
export function nativePackages(root: string): string[] {
  const modules = path.join(root, "node_modules")
  return installedPackageDirs(root)
    .filter(hasNativeCode)
    .map((dir) => path.relative(modules, dir).split(path.sep).join("/"))
}

export function shipsTypes(packageDir: string): boolean {
  const pkg = readJson(path.join(packageDir, "package.json"))
  if (!pkg) return false
  if (typeof pkg.types === "string" || typeof pkg.typings === "string") return true
  if (JSON.stringify(pkg.exports ?? "").includes('"types"')) return true
  return fs.existsSync(path.join(packageDir, "index.d.ts"))
}

/** Total bytes under a folder, to hold an install to a size cap. */
export function folderSize(dir: string): number {
  return fs.readdirSync(dir, { withFileTypes: true }).reduce((sum, e) => {
    const p = path.join(dir, e.name)
    return sum + (e.isDirectory() ? folderSize(p) : e.isFile() ? fs.statSync(p).size : 0)
  }, 0)
}

/** The DefinitelyTyped name for a package: "@scope/pkg" -> "@types/scope__pkg". */
export const typesPackageName = (name: string) => `@types/${name.replace(/^@/, "").replace("/", "__")}`

/** A typeless import fails the strict typecheck (TS7016), so a package with no types gets an empty declaration. */
export const stubDeclaration = (name: string) => `declare module "${name}"\ndeclare module "${name}/*"\n`
