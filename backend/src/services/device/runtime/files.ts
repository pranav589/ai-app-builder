// The files the phone runtime is served from: its own build (build.ts) and the package files apps require directly,
// such as a Google font's .ttf (entry.ts). Every path comes from a phone, so each must stay inside its folder.

import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

import { SDK_DEPS_DIR } from "../export"
import { readyRuntime, RUNTIME_PLATFORMS } from "./build"
import { PACKAGE_ASSET_TYPES } from "./entry"

const inside = (root: string, file: string) => file.startsWith(root + path.sep)

/** A file of the current runtime's build for `platform`, or null. */
export function runtimeFile(version: string, platform: string, rel: string): string | null {
  const runtime = readyRuntime()
  if (!runtime || runtime.version !== version || !RUNTIME_PLATFORMS.some((p) => p === platform)) return null
  const root = path.join(runtime.dir, platform)
  const file = path.resolve(root, rel)
  return inside(root, file) && fs.existsSync(file) ? file : null
}

const depsRequire = createRequire(path.join(SDK_DEPS_DIR, "package.json"))
const NODE_MODULES = path.join(SDK_DEPS_DIR, "node_modules")

/** A package's file an app requires by name ("@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf"), or null. */
export function packageAsset(spec: string): string | null {
  if (spec.startsWith(".") || path.isAbsolute(spec) || !PACKAGE_ASSET_TYPES.some((t) => spec.endsWith(`.${t}`))) return null
  try {
    const file = path.resolve(depsRequire.resolve(spec))
    return inside(NODE_MODULES, file) ? file : null
  } catch {
    return null
  }
}
