// Live phone preview: a long-lived Metro dev server per project a phone has open. The phone runs
// the development bundle with Fast Refresh and reaches this Metro only through this server
// (metro-proxy.ts for the bundle and assets, hmr-proxy.ts for the /hot socket), so an edit written
// into the project's export becomes a hot update on the phone in well under a second, keeping state.
//
// Bounded on purpose: Metro is heavy, so at most MAX_BUNDLERS run at once (least recently used goes
// first) and one no phone is following is stopped after IDLE_MS.

import { spawn, type ChildProcess } from "node:child_process"
import net from "node:net"
import path from "node:path"

import { killTree } from "./kill-tree"
import { deprioritize, expoChildEnv, METRO_WORKERS } from "./child-env"
import { hasHeadroom } from "./memory"

// A running Metro holds about 0.3 GB, and about 0.9 GB while it builds its first bundle (2 workers, measured 2026-12-09).
const MAX_BUNDLERS = Math.max(1, Number(process.env.DEVICE_MAX_BUNDLERS) || 3)
const IDLE_MS = 10 * 60_000
// A Metro used this recently is busy even with no phone socket open yet: it may be building the bundle a phone is
// about to fetch (the QR dialog warms it ahead of the scan), or a phone may be mid-load. Stopping it then killed that
// build mid-way, and two projects could keep stopping each other's.
const RECENT_MS = 2 * 60_000
const METRO_START_TIMEOUT_MS = 90_000

/** `port` resolves once Metro answers; `child` is set as soon as it's spawned. */
/** `warm`: the dev bundle a phone fetches first has been built, so a scan now doesn't wait for Metro. */
type Bundler = { port: Promise<number>; child?: ChildProcess; lastUsed: number; assetBase: string; warm: boolean }

const bundlers = new Map<string, Bundler>()
/** Open Fast Refresh sockets per project: a Metro someone is following is never reaped. */
const phones = new Map<string, number>()
/** The entry's own sockets (live-entry.ts), for what Fast Refresh can't deliver. */
const clients = new Map<string, Set<(message: object) => void>>()

/** Whether this project has a live Metro, i.e. whether an edit should go to it. */
export const isLive = (projectId: string) => bundlers.has(projectId)

/** Whether the project's live Metro has its first bundle built (false once it stops: the record goes with it). */
export const isWarm = (projectId: string) => bundlers.get(projectId)?.warm === true

export const markWarm = (projectId: string) => {
  const b = bundlers.get(projectId)
  if (b) b.warm = true
}

export const liveBundlerCount = () => bundlers.size

/** No room for another live Metro: the phone is served the project's last build instead (device.service.ts). */
export class LivePreviewBusyError extends Error {
  constructor() {
    super("No room for another live preview right now.")
  }
}

export function trackPhone(projectId: string): () => void {
  phones.set(projectId, (phones.get(projectId) ?? 0) + 1)
  return () => {
    const n = (phones.get(projectId) ?? 1) - 1
    if (n > 0) phones.set(projectId, n)
    else phones.delete(projectId)
    const b = bundlers.get(projectId)
    if (b) b.lastUsed = Date.now()
  }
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

/** "reload": app config changed (a development app reloads itself). "build": a newer production build landed. */
export function notifyPhones(projectId: string, message: { type: "reload" | "build" }) {
  for (const send of clients.get(projectId) ?? []) send(message)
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

/** Stops the project's Metro (only if it is still `which`, when given). */
function stopBundler(projectId: string, which?: Bundler) {
  const b = bundlers.get(projectId)
  if (!b || (which && b !== which)) return
  bundlers.delete(projectId)
  if (b.child) killTree(b.child)
}

function startBundler(projectId: string, projectDir: string, assetBase: string): Bundler {
  const bundler: Bundler = { port: Promise.resolve(0), lastUsed: Date.now(), assetBase, warm: false }
  bundler.port = (async () => {
    const port = await freePort()
    if (bundlers.get(projectId) !== bundler) throw new Error("Metro was stopped before it started.")
    // No CI: CI mode turns Metro's file watching off, and file watching is what makes an edit a hot update.
    const env = expoChildEnv(process.env, { EXPO_OFFLINE: "1", DEVICE_ASSET_BASE: assetBase })
    const expoCli = path.join(projectDir, "node_modules", "expo", "bin", "cli")
    const child = spawn(process.execPath, [expoCli, "start", "--localhost", "--port", String(port), "--max-workers", String(METRO_WORKERS)], { cwd: projectDir, env, stdio: "ignore", windowsHide: true })
    bundler.child = child
    deprioritize(child)
    child.on("exit", () => {
      if (bundlers.get(projectId) === bundler) bundlers.delete(projectId)
    })
    await waitForMetro(port, child)
    return port
  })()
  bundler.port.catch(() => stopBundler(projectId, bundler))
  return bundler
}

/**
 * The port of the project's Metro, started on `projectDir` (already synced) if it isn't running.
 * `assetBase` is where the phone reaches this Metro's assets; a Metro started for another one
 * (e.g. the machine's LAN address changed) is restarted, since its bundles name the old one.
 */
export function ensureMetro(projectId: string, projectDir: string, assetBase: string): Promise<number> {
  let bundler = bundlers.get(projectId)
  if (bundler && bundler.assetBase !== assetBase) {
    stopBundler(projectId)
    bundler = undefined
  }
  if (!bundler) {
    // Never stop a Metro a phone is following or that was just used: that would end someone's live preview mid-session.
    if (bundlers.size >= MAX_BUNDLERS || !hasHeadroom()) {
      const now = Date.now()
      const idle = [...bundlers.entries()].filter(([id, b]) => !phones.has(id) && now - b.lastUsed >= RECENT_MS).sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0]
      if (!idle) throw new LivePreviewBusyError()
      stopBundler(idle[0])
    }
    // Registered before its first await, so a second caller meanwhile waits for this one instead of starting another.
    bundler = startBundler(projectId, projectDir, assetBase)
    bundlers.set(projectId, bundler)
  }
  bundler.lastUsed = Date.now()
  return bundler.port
}

setInterval(() => {
  for (const [id, b] of bundlers) if (!phones.has(id) && Date.now() - b.lastUsed > IDLE_MS) stopBundler(id)
}, 60_000).unref()

process.once("exit", () => [...bundlers.keys()].forEach((id) => stopBundler(id)))
