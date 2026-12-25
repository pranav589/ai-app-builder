// Runs `expo export` for the phone runtime (runtime/build.ts) and the Tendril app's home screen (tendril-shell.ts), and
// uploads the home screen's export to S3, where its manifest (manifest.ts buildDeviceManifest) points.

import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { spawn } from "node:child_process"

import { deprioritize, expoChildEnv, METRO_WORKERS } from "./child-env"
import { putObject } from "@/lib/storage"
import type { BuildPlatform } from "@app/shared/api-types"

const gzipAsync = promisify(gzip)

const CONTENT_TYPE: Record<string, string> = {
  ".js": "application/javascript",
  ".hbc": "application/javascript",
  ".json": "application/json",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".xml": "application/xml",
  ".html": "text/html",
  ".css": "text/css",
}

function contentTypeFor(file: string): string {
  return CONTENT_TYPE[path.extname(file).toLowerCase()] ?? "application/octet-stream"
}

function listFilesRecursive(dir: string, base = dir): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, base))
    else out.push(path.relative(base, full))
  }
  return out
}

const UPLOAD_CONCURRENCY = 8

/** Runs `fn` over `items` with at most `limit` in flight; rejects on the first failure. */
async function mapConcurrent<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/** `dev`: a development bundle, as the phone runtime (runtime/build.ts) needs for React Refresh. */
export function runExportCli(cwd: string, outDir: string, platform: BuildPlatform, { dev = false } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const env = expoChildEnv() // no CI: it would change how Expo builds
    // Run expo's CLI through node directly: skips `npx`'s package lookup on every build, and with
    // no shell involved a space in outDir (this repo's own path has one) needs no quoting.
    const expoCli = path.join(cwd, "node_modules", "expo", "bin", "cli")
    // --no-bytecode: Expo Go can't load a precompiled Hermes bytecode bundle (the `expo export`
    // default) as an update -- "Expo Go runs plain JavaScript bundles, so it can't load this
    // update," found on a real device.
    const child = spawn(process.execPath, [expoCli, "export", "--platform", platform, "--no-bytecode", "--output-dir", outDir, "--max-workers", String(METRO_WORKERS), ...(dev ? ["--dev"] : [])], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    deprioritize(child)
    let log = ""
    child.stdout?.on("data", (d) => (log += d))
    child.stderr?.on("data", (d) => (log += d))
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (code === 0) resolve()
      // Killed from outside: most likely the server ran out of memory.
      else if (signal) reject(new Error("The server was busy. Try again."))
      else reject(new Error(log.trim().split(/\r?\n/).slice(-20).join("\n") || `expo export exited with code ${code}`))
    })
  })
}

/**
 * Uploads an `expo export` (and the project's app.json) under `s3Prefix`.
 * The Expo Updates protocol requires each asset's (and the bundle's) base64url SHA-256 hash for integrity verification;
 * Expo Go silently drops an asset it can't verify rather than erroring, which looked like "icons just don't show up" with
 * this omitted. Computed once here (the bytes are already in hand for upload) and stored alongside instead of re-hashing
 * on every manifest request.
 */
export async function uploadExport(outDir: string, projectDir: string, s3Prefix: string) {
  const hashes: Record<string, string> = {}
  await mapConcurrent(listFilesRecursive(outDir), UPLOAD_CONCURRENCY, async (rel) => {
    const relKey = rel.split(path.sep).join("/")
    const buf = await fs.promises.readFile(path.join(outDir, rel))
    hashes[relKey] = createHash("sha256").update(buf).digest("base64url")
    // The JS bundle is the bulk of the upload and compresses several-fold; the hash above stays
    // over the raw bytes since that is what the phone checks after decoding Content-Encoding.
    if (path.extname(rel) === ".js") await putObject(s3Prefix + relKey, await gzipAsync(buf), contentTypeFor(rel), "gzip")
    else await putObject(s3Prefix + relKey, buf, contentTypeFor(rel))
  })
  // app.json isn't part of `expo export`'s own output, but the manifest needs it for extra.expoClient.
  await putObject(s3Prefix + "app.json", fs.readFileSync(path.join(projectDir, "app.json")), "application/json")
  await putObject(s3Prefix + "hashes.json", Buffer.from(JSON.stringify(hashes)), "application/json")
}
