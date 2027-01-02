import ts from "typescript"
import { BACKEND_CALLS_MODULE } from "@app/shared/app-backend/providers"

// Just enough of react and the app's backend-calls module for a generated lib file to type-check on its own.
const STUBS = `
declare const __DEV__: boolean
declare module "react" {
  export function useState<T>(init: T): [T, (next: T | ((prev: T) => T)) => void]
  export function useState<T = undefined>(): [T | undefined, (next: T | undefined | ((prev: T | undefined) => T | undefined)) => void]
  export function useEffect(run: () => void | (() => void), deps: unknown[]): void
  export function useCallback<T>(fn: T, deps: unknown[]): T
  export function useRef<T>(init: T): { current: T }
}
declare module "${BACKEND_CALLS_MODULE}" {
  export function callFunction(name: string, body: unknown): Promise<{ data?: unknown; error?: { code?: string; message: string } }>
  export function streamFunction(name: string, body: Record<string, unknown>, onText: (piece: string) => void): Promise<{ data?: unknown; error?: { code?: string; message: string } }>
}
`

/** Type errors in a generated lib file (served at /app/lib/<name>.ts) plus a screen at /app/screen.ts that uses it; `stubs` declares any other module it imports. */
export function typeErrors(lib: { name: string; source: string }, usage: string, stubs = ""): string[] {
  const files: Record<string, string> = { "/app/stubs.d.ts": STUBS + stubs, [`/app/lib/${lib.name}.ts`]: lib.source, "/app/screen.ts": usage }
  const options: ts.CompilerOptions = { strict: true, noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, lib: ["lib.es2022.d.ts", "lib.dom.d.ts"], types: [] }
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile
  host.getSourceFile = (name, version) => (files[name] !== undefined ? ts.createSourceFile(name, files[name], version) : getSourceFile(name, version))
  host.fileExists = (name) => files[name] !== undefined || ts.sys.fileExists(name)
  host.readFile = (name) => files[name] ?? ts.sys.readFile(name)
  host.directoryExists = (dir) => dir.startsWith("/app") || ts.sys.directoryExists(dir)
  const program = ts.createProgram(Object.keys(files), options, host)
  return ts.getPreEmitDiagnostics(program).map((d) => `${d.file?.fileName ?? ""}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`)
}
