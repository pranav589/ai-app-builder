import { createRequire } from "node:module"
import { pathToFileURL } from "node:url"
import { Worker } from "node:worker_threads"

/**
 * Starts a worker thread on `file`: the bundled .js beside the server in production (scripts/build.mjs), the .ts source
 * in dev and tests. From source it needs tsx, and `--import tsx` doesn't take effect inside a worker thread, so a tiny
 * bootstrap registers it there first. tsx's ESM build, by path: its CommonJS register() points its loader at a file
 * that doesn't exist when run from a worker.
 */
export function spawnWorkerThread(file: string): Worker {
  if (!file.endsWith(".ts")) return new Worker(file)
  const tsxApi = pathToFileURL(createRequire(import.meta.url).resolve("tsx/esm/api").replace(/\.cjs$/, ".mjs")).href
  const boot = `import(${JSON.stringify(tsxApi)}).then((tsx) => { tsx.register(); return import(${JSON.stringify(pathToFileURL(file).href)}) })`
  return new Worker(boot, { eval: true })
}
