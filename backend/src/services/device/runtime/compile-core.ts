// Compiles one project file for the phone runtime (entry.ts): Babel with babel-preset-expo as Metro would run it for a
// development bundle (worklets, React Refresh, optionally the React Compiler), to a CommonJS module. Runs in the compile
// thread (compile.ts): cold, a file takes about 250 ms. Each result is kept in memory and on disk by its input, so an
// edit only compiles the files it changed and a restart (every deploy) starts warm.

import { createHash } from "node:crypto"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

import { DEVICE_ROOT, SDK_DEPS_DIR } from "../export"
import type { RuntimePlatform } from "./build"

// The preset and its Babel from the shared install: the same versions the runtime itself was built with.
const depsRequire = createRequire(path.join(SDK_DEPS_DIR, "package.json"))
type Babel = { transformSync: (code: string, options: object) => { code?: string | null } | null }
let babel: Babel | undefined
let preset: string | undefined
let worklets: string | undefined
let refreshPlugins: { refresh: string; typescript: string; jsx: string } | undefined

export type CompileOptions = { platform: RuntimePlatform; reactCompiler: boolean }

const CACHE_LIMIT = 20_000
const cache = new Map<string, string>()

export const COMPILED_DIR = path.join(DEVICE_ROOT, "_cache", "runtime-modules")
// A file nobody compiled for this long is removed when the thread starts; needing it again only costs one compile.
const KEEP_ON_DISK_MS = 30 * 24 * 3600_000

/** Removes compiled files not written for a month, so the folder doesn't grow forever. */
export function pruneCompiled(now = Date.now()) {
  if (!fs.existsSync(COMPILED_DIR)) return
  for (const name of fs.readdirSync(COMPILED_DIR)) {
    const file = path.join(COMPILED_DIR, name)
    if (now - fs.statSync(file).mtimeMs > KEEP_ON_DISK_MS) fs.rmSync(file, { force: true })
  }
}

// Raised when compileModule itself changes what it makes of the same source.
const OUTPUT_VERSION = 2

// The compilers' versions are part of every key: a new shared install compiles everything again.
let toolVersions: string | undefined
const versions = () =>
  (toolVersions ??= ["@babel/core", "babel-preset-expo", "react-native-worklets"].map((p) => `${p}@${(depsRequire(`${p}/package.json`) as { version: string }).version}`).join(","))

export function compileModule(file: string, source: string, { platform, reactCompiler }: CompileOptions): string {
  if (file.endsWith(".json")) return `module.exports = ${source}`
  const key = createHash("sha1").update(`${OUTPUT_VERSION}|${versions()}|${platform}|${reactCompiler}|${file}|`).update(source).digest("hex")
  const hit = cache.get(key) ?? readCompiled(key)
  if (hit !== undefined) return remember(key, hit)
  babel ??= depsRequire("@babel/core") as Babel
  preset ??= depsRequire.resolve("babel-preset-expo")
  worklets ??= depsRequire.resolve("react-native-worklets/plugin")
  const code =
    babel.transformSync(withRefreshSignatures(babel, file, source), {
      // Its name is how React Refresh and worklets tell modules apart; the runtime resolves imports itself.
      filename: path.posix.join("/project", file),
      babelrc: false,
      configFile: false,
      // Helpers inline: the runtime has no @babel/runtime to require them from. The worklets plugin is added here
      // rather than by the preset, which can't pass it options: a worklet's source map has it read the file from
      // disk, and there is no file, only this source.
      presets: [[preset, { enableBabelRuntime: false, worklets: false, reanimated: false }]],
      plugins: [[worklets, { disableSourceMaps: true }]],
      caller: { name: "metro", bundler: "metro", platform, isDev: true, isServer: false, isHMREnabled: false, supportsReactCompiler: reactCompiler },
      sourceMaps: false,
    })?.code ?? ""
  writeCompiled(key, code)
  return remember(key, code)
}

/**
 * Adds React Refresh's calls to the source as written, before the preset. The preset adds them after the React Compiler,
 * which hides what they record: `useState({ hours: [] })` has become `useState(t0)`, and some hook calls are no longer
 * seen as hooks. An edit to the state's shape then looked like no change, and the new code ran on the old state.
 */
function withRefreshSignatures(babel: Babel, file: string, source: string): string {
  refreshPlugins ??= {
    refresh: depsRequire.resolve("react-refresh/babel"),
    typescript: depsRequire.resolve("@babel/plugin-syntax-typescript"),
    jsx: depsRequire.resolve("@babel/plugin-syntax-jsx"),
  }
  const isTs = /\.tsx?$/.test(file)
  const syntax = [...(file.endsWith(".ts") ? [] : [refreshPlugins.jsx]), ...(isTs ? [[refreshPlugins.typescript, { isTSX: file.endsWith(".tsx") }]] : [])]
  return (
    babel.transformSync(source, {
      filename: path.posix.join("/project", file),
      babelrc: false,
      configFile: false,
      plugins: [...syntax, [refreshPlugins.refresh, { skipEnvCheck: true }]],
      retainLines: true,
      sourceMaps: false,
    })?.code ?? source
  )
}

function remember(key: string, code: string): string {
  if (!cache.has(key) && cache.size >= CACHE_LIMIT) cache.delete(cache.keys().next().value as string)
  cache.set(key, code)
  return code
}

function readCompiled(key: string): string | undefined {
  try {
    return fs.readFileSync(path.join(COMPILED_DIR, `${key}.js`), "utf8")
  } catch {
    return undefined
  }
}

function writeCompiled(key: string, code: string) {
  try {
    fs.mkdirSync(COMPILED_DIR, { recursive: true })
    // Written whole under another name first, so a crash mid-write can't leave half a module to be read later.
    const tmp = path.join(COMPILED_DIR, `${key}.${process.pid}.tmp`)
    fs.writeFileSync(tmp, code)
    fs.renameSync(tmp, path.join(COMPILED_DIR, `${key}.js`))
  } catch {
    // Only the next restart's speed depends on it.
  }
}

/**
 * A file Babel can't compile still opens: the module throws the error when it runs, so the phone shows and reports it
 * (device-errors.js), as Metro's red screen did, and the rest of the app is unaffected until something imports it.
 */
export function compiledOrThrowing(file: string, source: string, options: CompileOptions): string {
  try {
    return compileModule(file, source, options)
  } catch (e) {
    // Babel starts its message with the file's absolute path on this server.
    const reason = (e instanceof Error ? e.message : String(e)).split("\n")[0].replace(/^.*?\.(tsx?|jsx?|json): /, "")
    const message = `${file}: ${reason}`
    return `throw new SyntaxError(${JSON.stringify(message)})`
  }
}
