// Phase 10b: builds a project's current files into a real Expo static export
// (`expo export`) and uploads it to S3, so the public manifest route
// (app/api/device/[projectId]/manifest) can serve Expo Go a "build once, serve
// forever" app with no Metro process running at request time. Confirmed on a
// real phone (docs/verified-code-plan.md, Phase 10b POC notes) before this was
// written: Expo Go opens a statically served manifest + production bundle +
// assets with Metro fully stopped.
//
// Runs in-process (spawns `npx expo export`), not a queue: this app runs as a
// persistent server already (lib/device/lane.ts's Metro lane depends on the
// same assumption), so a build left running after the triggering request
// returns completes normally as part of that same long-lived process.

import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"
import { spawn, type ChildProcess } from "node:child_process"
import { and, eq } from "drizzle-orm"

import { db, deviceBuilds } from "@/db"
import { withBackend } from "@/lib/app-project/with-backend"
import { withPackageFiles } from "@/lib/packages/packages.service"
import { DEVICE_ROOT, DeviceDepsMissingError, exportExpoProject } from "@/lib/device/export"
import { isLive, isWarm } from "./hot"
import { notifyPhones } from "./phones"
import { killTree } from "./kill-tree"
import { deprioritize, expoChildEnv, METRO_WORKERS } from "./child-env"
import { hasHeadroom } from "./memory"
import { createLimiter } from "../limiter"
import { getObjectJson, putObject } from "@/lib/storage"
import { logTiming } from "@/lib/timing"
import type { BuildPlatform } from "@app/shared/api-types"
import type { FileMap } from "@app/shared/verify/types"

const gzipAsync = promisify(gzip)

const EXPORT_ROOT = path.join(DEVICE_ROOT, "_hosted-export")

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

/**
 * The builds running in this process. A run that is no longer the one registered for its
 * project was stopped, so it must not write its outcome over the row (which may by now
 * belong to a newer build).
 */
type Run = { child?: ChildProcess }
const runs = new Map<string, Run>()

// One `expo export` needs about 0.8 GB while it runs with 2 workers (measured 2026-12-09), so builds for different projects wait
// their turn instead of all starting at once; the build row stays "building" while it waits.
const exportSlot = createLimiter(Math.max(1, Number(process.env.DEVICE_EXPORT_CONCURRENCY) || 1))

/** How many exports are running and waiting for their turn (for the memory log). */
export const exportLoad = () => exportSlot.load()

// With too little free memory an export waits (its row already says "building") rather than swapping the server; past
// this it runs anyway, so a slow leak elsewhere can't stall builds for good.
const HEADROOM_WAIT_MS = 2 * 60_000
const HEADROOM_POLL_MS = 2000

// A phone opens the live preview, not this export, whenever it can: let the live bundle have the CPUs first so the QR
// isn't held back by the fallback build.
const LIVE_WARM_WAIT_MS = 90_000

async function waitForLiveWarm(projectId: string, isCurrent: () => boolean) {
  const t0 = Date.now()
  while (isLive(projectId) && !isWarm(projectId) && isCurrent() && Date.now() - t0 < LIVE_WARM_WAIT_MS) await new Promise((r) => setTimeout(r, HEADROOM_POLL_MS))
}

async function waitForHeadroom(isCurrent: () => boolean) {
  const t0 = Date.now()
  while (!hasHeadroom() && isCurrent() && Date.now() - t0 < HEADROOM_WAIT_MS) await new Promise((r) => setTimeout(r, HEADROOM_POLL_MS))
}

export function runExportCli(cwd: string, outDir: string, platform: BuildPlatform, run: Run = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const env = expoChildEnv() // no CI: it would change how Expo builds
    // Run expo's CLI through node directly: skips `npx`'s package lookup on every build, and with
    // no shell involved a space in outDir (this repo's own path has one) needs no quoting.
    const expoCli = path.join(cwd, "node_modules", "expo", "bin", "cli")
    // --no-bytecode: Expo Go can't load a precompiled Hermes bytecode bundle (the `expo export`
    // default) as an update -- "Expo Go runs plain JavaScript bundles, so it can't load this
    // update," found on a real device. Fine for this use case: this build only has to run in
    // Expo Go, never in a standalone compiled app that would want the faster bytecode.
    const child = spawn(process.execPath, [expoCli, "export", "--platform", platform, "--no-bytecode", "--output-dir", outDir, "--max-workers", String(METRO_WORKERS)], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    run.child = child
    deprioritize(child)
    let log = ""
    child.stdout?.on("data", (d) => (log += d))
    child.stderr?.on("data", (d) => (log += d))
    child.on("error", reject)
    child.on("exit", (code, signal) => {
      if (code === 0) resolve()
      // Killed from outside (Stop kills it too, but a stopped run's outcome is ignored): most likely the server ran out of memory.
      else if (signal) reject(new Error("The server was busy. Try the build again."))
      else reject(new Error(log.trim().split(/\r?\n/).slice(-20).join("\n") || `expo export exited with code ${code}`))
    })
  })
}

/**
 * Starts a build for `projectId` if one isn't already running; returns immediately
 * (the build continues after this resolves -- poll `deviceBuilds` for its status).
 * `currentVersion` is `projects.currentVersion` at the moment of the request, stored
 * once the build is ready so the UI can tell "built" from "built, but now stale".
 */
/** Whether this process is running a build for `projectId` right now (builds never outlive the process that started them). */
export const isDeviceBuildRunning = (projectId: string) => runs.has(projectId)

export async function startDeviceBuild(opts: {
  projectId: string
  userId: string
  files: FileMap
  currentVersion: number
  platform: BuildPlatform
}): Promise<void> {
  const { projectId, userId, files, currentVersion, platform } = opts

  // Only a build this process is running counts as in progress. A row still
  // saying "building" with no run here was orphaned by a server restart (dev's
  // `node --watch` restarts on every backend edit): no process will ever
  // finish it, so it must not block a new build.
  if (isDeviceBuildRunning(projectId)) return
  await db
    .insert(deviceBuilds)
    .values({ projectId, userId, status: "building", platform })
    .onConflictDoUpdate({ target: deviceBuilds.projectId, set: { status: "building", platform, error: null, updatedAt: new Date() } })

  const run: Run = {}
  runs.set(projectId, run)
  runBuild(projectId, files, currentVersion, platform, run).catch(() => {
    // Failures are already recorded on the row inside runBuild; nothing more to do here.
  })
}

type Uploads = { hashes: Record<string, string>; locations: Record<string, string> }

/**
 * Uploads an `expo export` (and the project's app.json) under `s3Prefix`, sending only what differs from `prev`.
 * The Expo Updates protocol requires each asset's (and the bundle's) base64url SHA-256 hash for integrity verification;
 * Expo Go silently drops an asset it can't verify rather than erroring, which looked like "icons just don't show up" with
 * this omitted. Computed once here (the bytes are already in hand for upload) and stored alongside instead of re-hashing
 * on every manifest request.
 */
export async function uploadExport(outDir: string, projectDir: string, s3Prefix: string, prev: Uploads = { hashes: {}, locations: {} }) {
  const hashes: Record<string, string> = {}
  // Where each file is stored: under this build's prefix, or (unchanged) wherever an earlier build put it.
  const locations: Record<string, string> = {}
  let reused = 0
  await mapConcurrent(listFilesRecursive(outDir), UPLOAD_CONCURRENCY, async (rel) => {
    const relKey = rel.split(path.sep).join("/")
    const buf = await fs.promises.readFile(path.join(outDir, rel))
    hashes[relKey] = createHash("sha256").update(buf).digest("base64url")
    // The manifest route reads metadata.json from this build's own prefix.
    if (relKey !== "metadata.json" && prev.hashes[relKey] === hashes[relKey] && prev.locations[relKey]) {
      locations[relKey] = prev.locations[relKey]
      reused++
      return
    }
    locations[relKey] = s3Prefix + relKey
    // The JS bundle is the bulk of the upload and compresses several-fold; the hash above stays
    // over the raw bytes since that is what the phone checks after decoding Content-Encoding.
    if (path.extname(rel) === ".js") await putObject(s3Prefix + relKey, await gzipAsync(buf), contentTypeFor(rel), "gzip")
    else await putObject(s3Prefix + relKey, buf, contentTypeFor(rel))
  })
  // app.json isn't part of `expo export`'s own output (only the bundle/assets/metadata are),
  // but the manifest route needs it for extra.expoClient -- upload it alongside under the
  // same prefix instead of duplicating app config into Postgres.
  await putObject(s3Prefix + "app.json", fs.readFileSync(path.join(projectDir, "app.json")), "application/json")
  await Promise.all([
    putObject(s3Prefix + "hashes.json", Buffer.from(JSON.stringify(hashes)), "application/json"),
    putObject(s3Prefix + "locations.json", Buffer.from(JSON.stringify(locations)), "application/json"),
  ])
  return { hashes, reused }
}

/**
 * Where the previous build of this project put each file, with its hash, so
 * this build re-uploads only what changed (usually just the JS bundle; fonts
 * and images are byte-identical between builds). Builds are never deleted, so
 * those objects stay valid; a cleanup added later must keep every key a newer
 * build's locations.json still points to.
 */
async function previousUploads(projectId: string): Promise<Uploads> {
  const [row] = await db.select({ s3Prefix: deviceBuilds.s3Prefix }).from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  const prefix = row?.s3Prefix
  if (!prefix) return { hashes: {}, locations: {} }
  const [hashes, locations] = await Promise.all([getObjectJson<Record<string, string>>(prefix + "hashes.json"), getObjectJson<Record<string, string>>(prefix + "locations.json")])
  return { hashes: hashes ?? {}, locations: Object.fromEntries(Object.keys(hashes ?? {}).map((k) => [k, locations?.[k] ?? prefix + k])) }
}

async function runBuild(projectId: string, files: FileMap, currentVersion: number, platform: BuildPlatform, run: Run): Promise<void> {
  const buildId = `${Date.now()}-${randomBytes(4).toString("hex")}`
  const outDir = path.join(EXPORT_ROOT, projectId, buildId)

  try {
    const t0 = Date.now()
    const projectDir = exportExpoProject(projectId, await withPackageFiles((await withBackend(projectId, files)).files))
    fs.rmSync(outDir, { force: true, recursive: true })
    const tPrepared = Date.now()

    // Read alongside the export rather than after it.
    const prevP = previousUploads(projectId)
    await exportSlot(async () => {
      // Stopped while it waited for its turn: there is no process to kill, so just don't start one.
      if (runs.get(projectId) !== run) throw new Error("Stopped by you.")
      await waitForLiveWarm(projectId, () => runs.get(projectId) === run)
      await waitForHeadroom(() => runs.get(projectId) === run)
      if (runs.get(projectId) !== run) throw new Error("Stopped by you.")
      await runExportCli(projectDir, outDir, platform, run)
    })
    const tExported = Date.now()
    const prev = await prevP

    const s3Prefix = `device/${projectId}/${buildId}/` // buildIdOf (manifest.ts) reads the id back
    const { hashes, reused } = await uploadExport(outDir, projectDir, s3Prefix, prev)
    logTiming(projectId, `device-build ${platform}`, Date.now() - t0, `prepare=${tPrepared - t0}ms export=${tExported - tPrepared}ms upload=${Date.now() - tExported}ms reused=${reused}/${Object.keys(hashes).length}`)

    if (runs.get(projectId) !== run) return
    runs.delete(projectId)
    await db
      .update(deviceBuilds)
      .set({ status: "ready", s3Prefix, builtVersion: currentVersion, error: null, updatedAt: new Date(), finishedAt: new Date() })
      .where(eq(deviceBuilds.projectId, projectId))
    notifyPhones(projectId, { type: "build", id: buildId, live: isLive(projectId) })
  } catch (e) {
    if (runs.get(projectId) !== run) return
    runs.delete(projectId)
    const error = e instanceof Error ? e.message : String(e)
    await db.update(deviceBuilds).set({ status: "failed", error, updatedAt: new Date(), finishedAt: new Date() }).where(eq(deviceBuilds.projectId, projectId))
  } finally {
    fs.rmSync(outDir, { force: true, recursive: true })
  }
}

/**
 * Stops a build that is still marked "building": kills its `expo export` if it runs in this
 * process, and marks the row failed either way, since a build orphaned by a restart has no
 * process left to ever finish it. Returns false when there was nothing to stop.
 */
export async function cancelDeviceBuild(projectId: string): Promise<boolean> {
  const run = runs.get(projectId)
  runs.delete(projectId)
  if (run?.child) killTree(run.child)
  const stopped = await db
    .update(deviceBuilds)
    .set({ status: "failed", error: "Stopped by you.", updatedAt: new Date(), finishedAt: new Date() })
    .where(and(eq(deviceBuilds.projectId, projectId), eq(deviceBuilds.status, "building")))
    .returning({ projectId: deviceBuilds.projectId })
  return stopped.length > 0
}
