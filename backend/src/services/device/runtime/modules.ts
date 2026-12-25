// A project as the phone runtime (entry.ts) runs it: each code file compiled on its own (compile.ts), keyed by path.

import { PACKAGE_FILES_DIR } from "@app/shared/app-project/project"
import type { FileMap } from "@app/shared/verify/types"
import { runtimePackages, type RuntimePlatform } from "./build"
import { compileFiles } from "./compile"
import { PACKAGE_ASSET_TYPES } from "./entry"

export type ModuleMap = Record<string, string>

// Read by Expo or the tooling, never imported by the app.
const NOT_MODULES = new Set(["package.json", "app.json", "tsconfig.json", "eas.json", "babel.config.js", "metro.config.js"])
const isModule = (file: string) => /\.(tsx?|jsx?|json)$/.test(file) && !file.endsWith(".d.ts") && !NOT_MODULES.has(file)

/** The app.json switch Metro reads for the React Compiler. */
function usesReactCompiler(files: FileMap): boolean {
  try {
    const appJson = JSON.parse(files["app.json"] ?? "{}")
    return Boolean((appJson.expo ?? appJson).experiments?.reactCompiler)
  } catch {
    return false
  }
}

export async function projectModules(files: FileMap, platform: RuntimePlatform): Promise<ModuleMap> {
  const code = Object.entries(files).filter(([file]) => isModule(file))
  const compiled = await compileFiles(code, { platform, reactCompiler: usesReactCompiler(files) })
  return Object.fromEntries(code.map(([file], i) => [file, compiled[i]]))
}

let provided: Set<string> | undefined
const REQUIRE = /\brequire\("([^"]+)"\)/g
const isAssetFile = (spec: string) => PACKAGE_ASSET_TYPES.some((t) => spec.endsWith(`.${t}`))

/**
 * What the modules import that the runtime can't supply, the way entry.ts resolves it: a package it doesn't hold, or a
 * file of the project's own that isn't code (the project's files are text, so there is nothing to serve for it). Empty
 * when the runtime can run the project.
 */
export function missingImports(modules: ModuleMap): string[] {
  provided ??= new Set(runtimePackages())
  const missing = new Set<string>()
  for (const code of Object.values(modules)) {
    for (const [, spec] of code.matchAll(REQUIRE)) {
      const local = spec.startsWith(".") || spec.startsWith("@/")
      if (local ? isAssetFile(spec) : !(provided.has(spec) || `${PACKAGE_FILES_DIR}/${spec}.js` in modules || isAssetFile(spec))) missing.add(spec)
    }
  }
  return [...missing].sort()
}
