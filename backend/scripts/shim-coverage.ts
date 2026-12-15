// Lists what the preview's stand-ins lack. A generated app type-checks against the real package, so it may call anything the
// package exports; the preview then runs it against a shim, and a name the shim doesn't have is a crash that only
// shows in the preview. This loads every allowed package through the real preview loader (in Chromium) and diffs its
// export names with the real package's value exports, read from the type bundle.
// Usage: npx tsx scripts/shim-coverage.ts [package ...]
import path from "node:path"
import ts from "typescript"

import { ALLOWED_PACKAGES } from "@app/shared/app-project/project"
import { baseWorkspace } from "../src/services/app-project/__tests__/test-workspace"
import { BACKEND_ROOT } from "../src/services/verify/gates/backend-root"
import { openPreview } from "./preview-page"

const BUNDLE = path.join(BACKEND_ROOT, "vendor/type-bundle")
const OPTIONS: ts.CompilerOptions = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX, skipLibCheck: true, types: [], noEmit: true, esModuleInterop: true }

/** The names a package exports as values (not types), or null when the type bundle has no such package. */
function realExports(spec: string): string[] | null {
  const resolved = ts.resolveModuleName(spec, path.join(BUNDLE, "probe.ts"), OPTIONS, ts.sys).resolvedModule
  if (!resolved) return null
  const program = ts.createProgram([resolved.resolvedFileName], OPTIONS)
  const checker = program.getTypeChecker()
  const file = program.getSourceFile(resolved.resolvedFileName)
  const module = file && checker.getSymbolAtLocation(file)
  if (!module) return []
  return checker
    .getExportsOfModule(module)
    .filter((e) => (e.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(e) : e).flags & ts.SymbolFlags.Value)
    .map((e) => e.name)
    .filter((n) => n !== "default")
}

const wanted = process.argv.slice(2)
const specs = wanted.length ? wanted : [...ALLOWED_PACKAGES]
const probe = `// Loads each package the way an app's import would, and reports its export names.
const load = require
const out = {}
for (const spec of ${JSON.stringify(specs)}) {
  try {
    out[spec] = Object.keys(load(spec))
  } catch (e) {
    out[spec] = "ERROR: " + (e && e.message)
  }
}
globalThis.__shims = out
export default function Probe() {
  return null
}
`

const { page, browser } = await openPreview(baseWorkspace(probe), "app/home.tsx", "ios")
const shim = (await page.evaluate("globalThis.__shims")) as Record<string, string[] | string>
await browser.close()

let total = 0
for (const spec of specs) {
  const have = shim[spec]
  if (typeof have === "string") {
    console.log(`${spec}: ${have}`)
    continue
  }
  const real = realExports(spec)
  if (!real) continue
  const missing = real.filter((n) => !have.includes(n))
  total += missing.length
  if (missing.length) console.log(`${spec}: ${missing.length} of ${real.length} missing\n  ${missing.join(", ")}`)
}
console.log(total ? `\n${total} exports are missing from the preview.` : "\nEvery export is covered.")
