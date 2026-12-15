// Live phone preview: a long-lived Metro dev server per project a phone has open. The phone runs
// the development bundle with Fast Refresh and reaches this Metro only through this server
// (metro-proxy.ts for the bundle and assets, hmr-proxy.ts for the /hot socket), so an edit written
// into the project's export becomes a hot update on the phone in well under a second, keeping state.
//
// Bounded on purpose: Metro is heavy, so at most MAX_BUNDLERS run at once and one no phone is following is stopped
// after IDLE_MS, or soon after the project's page is closed everywhere, phone or not: edits come from that page. When they're all taken, projects wait their turn (queue.ts), and only then does a project nobody is
// editing give its place up, even with a phone on it.

import { spawn, type ChildProcess } from "node:child_process"
import net from "node:net"
import path from "node:path"

import { killTree } from "./kill-tree"
import { deprioritize, expoChildEnv, METRO_WORKERS } from "./child-env"
import { hasHeadroom } from "./memory"
import { leaveQueue, nextInLine } from "./queue"
import { isProjectOpen, publishProjectStatus } from "../http/project-events"
import { logTiming } from "@/lib/timing"

// A running Metro holds about 0.3 GB, and about 0.9 GB while it builds its first bundle (2 workers, measured 2026-12-09).
const MAX_BUNDLERS = Math.max(1, Number(process.env.DEVICE_MAX_BUNDLERS) || 3)
const IDLE_MS = 10 * 60_000
// Long enough for a page reload, or a browser reconnecting its status stream, not to count as leaving.
const CLOSED_GRACE_MS = 15_000
// A Metro used this recently is busy even with no phone socket open yet: it may be building the bundle a phone is
// about to fetch (the QR dialog warms it ahead of the scan), or a phone may be mid-load. Stopping it then killed that
// build mid-way, and two projects could keep stopping each other's.
const RECENT_MS = 2 * 60_000
// With someone waiting, a project with a phone on it that nobody edited, opened or loaded for this long gives way.
const FOLLOWED_IDLE_MS = 3 * 60_000
const METRO_START_TIMEOUT_MS = 90_000

/** `port` resolves once Metro answers; `child` is set as soon as it's spawned. */
/** `warm`: the dev bundle a phone fetches first has been built, so a scan now doesn't wait for Metro. */
type Bundler = { port: Promise<number>; child?: ChildProcess; lastUsed: number; assetBase: string; warm: boolean; closedSince?: number }

const bundlers = new Map<string, Bundler>()
/** Open Fast Refresh sockets per project: a Metro someone is following is never reaped. */
const phones = new Map<string, number>()
/** Projects whose Metro made way for another one. They only come back when someone asks again (an edit, the dialog's
 *  Resume): if a dialog left open rejoined by itself, idle projects would keep taking the slot from each other. */
const released = new Set<string>()

/** Whether this project has a live Metro, i.e. whether an edit should go to it. */
export const isLive = (projectId: string) => bundlers.has(projectId)

/** Whether the project's live Metro has its first bundle built (false once it stops: the record goes with it). */
export const isWarm = (projectId: string) => bundlers.get(projectId)?.warm === true

export const markWarm = (projectId: string) => {
  const b = bundlers.get(projectId)
  if (b) b.warm = true
  touchLive(projectId)
}

/** Counts as use: someone is working on this project. */
export const touchLive = (projectId: string) => {
  const b = bundlers.get(projectId)
  if (b) b.lastUsed = Date.now()
}

/** Whether a phone's Fast Refresh socket is joined to the project's Metro, i.e. whether a written file reaches it. */
export const isFollowed = (projectId: string) => phones.has(projectId)

export const wasReleased = (projectId: string) => released.has(projectId)
export const clearReleased = (projectId: string) => void released.delete(projectId)

export const liveBundlerCount = () => bundlers.size

/** No live Metro for this project now (no room, or nobody has its page open): the phone is served the project's last build instead (device.service.ts). */
export class LivePreviewUnavailableError extends Error {
  constructor() {
    super("The live preview isn't available right now.")
  }
}

export function trackPhone(projectId: string): () => void {
  phones.set(projectId, (phones.get(projectId) ?? 0) + 1)
  return () => {
    const n = (phones.get(projectId) ?? 1) - 1
    if (n > 0) phones.set(projectId, n)
    else phones.delete(projectId)
    touchLive(projectId)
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

/** Stops the project's Metro (only if it is still `which`, when given). */
function stopBundler(projectId: string, which?: Bundler) {
  const b = bundlers.get(projectId)
  if (!b || (which && b !== which)) return
  bundlers.delete(projectId)
  if (b.child) killTree(b.child)
}

function startBundler(projectId: string, projectDir: string, assetBase: string, prepare: () => Promise<unknown>): Bundler {
  const bundler: Bundler = { port: Promise.resolve(0), lastUsed: Date.now(), assetBase, warm: false }
  bundler.port = (async () => {
    await prepare()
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

/** What has to stop for the project to get a Metro (nothing, or one other), or null when it has to wait. */
function roomFor(projectId: string): { stop?: string } | null {
  const next = nextInLine()
  if (next && next.projectId !== projectId) return null
  if (bundlers.size < MAX_BUNDLERS && hasHeadroom()) return {}
  const now = Date.now()
  const [idle] = [...bundlers.entries()]
    .map(([id, b]) => ({ id, followed: phones.has(id), idleMs: now - b.lastUsed }))
    // Ending a phone's live preview is only worth it for someone who is waiting for one.
    .filter((b) => (b.followed ? next && b.idleMs >= FOLLOWED_IDLE_MS : b.idleMs >= RECENT_MS))
    .sort((a, b) => Number(a.followed) - Number(b.followed) || b.idleMs - a.idleMs)
  return idle ? { stop: idle.id } : null
}

export const hasRoomFor = (projectId: string) => roomFor(projectId) !== null

/**
 * The port of the project's Metro, started on `projectDir` if it isn't running. `prepare` writes the project's files
 * there first; the slot is already taken while it runs, so two projects can't both be given the last one.
 * `assetBase` is where the phone reaches this Metro's assets; a Metro started for another one
 * (e.g. the machine's LAN address changed) is restarted, since its bundles name the old one.
 */
export function ensureMetro(projectId: string, projectDir: string, assetBase: string, prepare: () => Promise<unknown>): Promise<number> {
  let bundler = bundlers.get(projectId)
  if (!bundler || bundler.assetBase !== assetBase) {
    // Restarting its own Metro keeps the slot it has.
    if (bundler) stopBundler(projectId)
    else {
      const room = roomFor(projectId)
      if (!room) throw new LivePreviewUnavailableError()
      if (room.stop) {
        stopBundler(room.stop)
        released.add(room.stop)
        // No row changed, so the database sends nothing: an open dialog learns here that its live preview is paused.
        publishProjectStatus(room.stop, "device_builds")
      }
    }
    // Registered before its first await, so a second caller meanwhile waits for this one instead of starting another.
    bundler = startBundler(projectId, projectDir, assetBase, prepare)
    bundlers.set(projectId, bundler)
    leaveQueue(projectId)
    released.delete(projectId)
  }
  bundler.lastUsed = Date.now()
  return bundler.port
}

setInterval(() => {
  const now = Date.now()
  for (const [id, b] of bundlers) {
    b.closedSince = isProjectOpen(id) ? undefined : (b.closedSince ?? now)
    const closed = b.closedSince !== undefined && now - b.closedSince >= CLOSED_GRACE_MS
    if (!closed && (phones.has(id) || now - b.lastUsed <= IDLE_MS)) continue
    logTiming(id, "device-live stop", 0, closed ? "project page closed" : "idle")
    stopBundler(id)
  }
}, 5000).unref()

process.once("exit", () => [...bundlers.keys()].forEach((id) => stopBundler(id)))
