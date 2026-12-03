// Hot updates for a phone that has a project open: a long-lived Metro per active
// project, so an edit turns into a new JS bundle in well under a second instead of
// the ~9 s a fresh `expo export` costs. The bundle is kept in memory and served
// straight from this server (device.controller's bundle route), then every
// connected phone is told over its socket (live-socket.ts) to reload.
//
// Bounded on purpose: Metro is heavy, so at most MAX_BUNDLERS run at once (least
// recently used goes first) and an idle one is stopped. A project without one
// simply falls back to a normal `expo export` build.

import { spawn, type ChildProcess } from "node:child_process"
import { createHash } from "node:crypto"
import net from "node:net"
import path from "node:path"
import { promisify } from "node:util"
import { gzip } from "node:zlib"

import { logTiming } from "@/lib/timing"
import { DEVICE_ENTRY } from "./live-entry"
import { killTree } from "./kill-tree"
import { expoChildEnv } from "./child-env"
import type { BuildPlatform } from "@app/shared/api-types"

const gzipAsync = promisify(gzip)

const MAX_BUNDLERS = 3
const IDLE_MS = 10 * 60_000
const METRO_START_TIMEOUT_MS = 90_000

export type HotBundle = { hash: string; gz: Buffer; bytes: number; version: number; platform: BuildPlatform }

type Bundler = { port: number; child: ChildProcess; ready: Promise<void>; lastUsed: number }

const bundlers = new Map<string, Bundler>()
const hotBundles = new Map<string, HotBundle>()
const clients = new Map<string, Set<(message: object) => void>>()

export const getHot = (projectId: string) => hotBundles.get(projectId)
export const hasHotClients = (projectId: string) => (clients.get(projectId)?.size ?? 0) > 0
/** Whether a phone is (or recently was) following this project live, i.e. whether an edit is worth a hot bundle. */
export const isHotActive = (projectId: string) => bundlers.has(projectId) || hasHotClients(projectId)

/** Forgets the hot bundle once a full build of `version` or later exists, since that build is what the manifest should serve then. */
export function clearHot(projectId: string, version: number) {
  const hot = hotBundles.get(projectId)
  if (hot && hot.version <= version) hotBundles.delete(projectId)
}

export function subscribe(projectId: string, send: (message: object) => void): () => void {
  const set = clients.get(projectId) ?? new Set()
  set.add(send)
  clients.set(projectId, set)
  return () => {
    set.delete(send)
    if (!set.size) clients.delete(projectId)
  }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once("error", reject)
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo
      server.close(() => resolve(port))
    })
  })
}

async function waitForMetro(port: number, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + METRO_START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode != null) throw new Error("Metro exited before it was ready.")
    try {
      const res = await fetch(`http://127.0.0.1:${port}/status`, { signal: AbortSignal.timeout(1000) })
      if ((await res.text()).includes("packager-status:running")) return
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  throw new Error("Metro didn't start in time.")
}

function stopBundler(projectId: string) {
  const b = bundlers.get(projectId)
  if (!b) return
  bundlers.delete(projectId)
  killTree(b.child)
}

async function ensureBundler(projectId: string, projectDir: string): Promise<Bundler> {
  const existing = bundlers.get(projectId)
  if (existing) {
    existing.lastUsed = Date.now()
    await existing.ready
    return existing
  }
  if (bundlers.size >= MAX_BUNDLERS) {
    const [oldest] = [...bundlers.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)
    stopBundler(oldest[0])
  }

  const port = await freePort()
  const env = expoChildEnv(process.env, { EXPO_OFFLINE: "1" }) // no CI: CI mode turns Metro's file watching off
  const expoCli = path.join(projectDir, "node_modules", "expo", "bin", "cli")
  // --no-dev: the production bundle (what the phone should run), not a dev bundle with HMR runtime.
  const child = spawn(process.execPath, [expoCli, "start", "--localhost", "--port", String(port), "--no-dev"], { cwd: projectDir, env, stdio: "ignore", windowsHide: true })
  const bundler: Bundler = { port, child, lastUsed: Date.now(), ready: Promise.resolve() }
  bundler.ready = waitForMetro(port, child)
  bundlers.set(projectId, bundler)
  child.on("exit", () => {
    if (bundlers.get(projectId) === bundler) bundlers.delete(projectId)
  })
  try {
    await bundler.ready
  } catch (e) {
    stopBundler(projectId)
    throw e
  }
  return bundler
}

const bundleUrl = (port: number, platform: BuildPlatform) =>
  `http://127.0.0.1:${port}/${path.basename(DEVICE_ENTRY, ".js")}.bundle?platform=${platform}&dev=false&hot=false&lazy=true&minify=false&transform.engine=hermes&transform.bytecode=0&transform.routerRoot=app&unstable_transformProfile=hermes-stable`

/**
 * Bundles the project in `projectDir` (already synced to its latest files) with its
 * warm Metro, stores the result as the project's hot bundle and tells every connected
 * phone. `expectChange` says the files just changed: Metro hears about a write a
 * moment later through its file watcher, so a bundle identical to the last one is
 * fetched again rather than trusted.
 */
export async function refreshHot(projectId: string, projectDir: string, opts: { platform: BuildPlatform; version: number; expectChange: boolean }): Promise<HotBundle> {
  const bundler = await ensureBundler(projectId, projectDir)
  const previous = hotBundles.get(projectId)
  let raw: Buffer
  let hash: string
  for (let attempt = 0; ; attempt++) {
    if (opts.expectChange) await new Promise((r) => setTimeout(r, attempt === 0 ? 120 : 400))
    const res = await fetch(bundleUrl(bundler.port, opts.platform))
    if (!res.ok) throw new Error(`Metro couldn't bundle the app (${res.status}): ${(await res.text()).slice(0, 600)}`)
    raw = Buffer.from(await res.arrayBuffer())
    hash = createHash("sha256").update(raw).digest("base64url")
    if (!opts.expectChange || !previous || hash !== previous.hash || attempt >= 2) break
  }
  bundler.lastUsed = Date.now()
  const hot: HotBundle = { hash, gz: await gzipAsync(raw), bytes: raw.length, version: opts.version, platform: opts.platform }
  hotBundles.set(projectId, hot)
  if (hash !== previous?.hash) {
    const phones = clients.get(projectId) ?? new Set()
    for (const send of phones) send({ type: "update", hash })
    logTiming(projectId, "device-signal", 0, `phones=${phones.size}`)
  }
  return hot
}

setInterval(() => {
  for (const [id, b] of bundlers) if (!hasHotClients(id) && Date.now() - b.lastUsed > IDLE_MS) stopBundler(id)
}, 60_000).unref()

process.once("exit", () => [...bundlers.keys()].forEach(stopBundler))
