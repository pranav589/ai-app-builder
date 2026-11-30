import { and, eq } from "drizzle-orm"
import { db, deviceBuilds, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { DeviceDepsMissingError, syncExpoProject } from "./export"
import { deviceLaneStatus, MetroPortBusyError, startDeviceLane, stopDeviceLane } from "./lane"
import { cancelDeviceBuild, isDeviceBuildRunning, startDeviceBuild } from "./build"
import { getHot, isHotActive, refreshHot } from "./hot"
import { lanIPv4 } from "./lan"
import { buildDeviceManifest, type DeviceManifestPlatform } from "./manifest"
import type { BuildPlatform } from "@app/shared/api-types"
import { withBackend } from "@/lib/app-project/with-backend"
import { logTiming } from "@/lib/timing"
import { workspaceFromDoc } from "../verify/workspace"
import { withCurrentPlatform } from "../agent/verify-glue"

export function publicDeviceHost(reqHost?: string, backendPort = 4000): string {
  if (process.env.NODE_ENV === "production") return reqHost || "localhost:4000"
  return `${lanIPv4() ?? "localhost"}:${backendPort}`
}

/** Where a phone reaches this server over HTTP and over the live socket: plain on the LAN in dev, TLS in production. */
function publicDeviceOrigin(reqHost?: string) {
  const secure = process.env.NODE_ENV === "production"
  const host = publicDeviceHost(reqHost)
  return { http: `${secure ? "https" : "http"}://${host}`, ws: `${secure ? "wss" : "ws"}://${host}` }
}

export async function getMetroLaneStatus(userId: string, projectId: string) {
  if (process.env.NODE_ENV === "production") {
    throw Object.assign(new Error("Not available."), { status: 404 })
  }
  const [project] = await db
    .select({ id: projects.id, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  return deviceLaneStatus(projectId)
}

export async function startMetroLane(userId: string, projectId: string) {
  if (process.env.NODE_ENV === "production") {
    throw Object.assign(new Error("Not available."), { status: 404 })
  }
  const [project] = await db
    .select({ id: projects.id, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  const workspace = withCurrentPlatform(workspaceFromDoc(readAppDoc(project.previewScreens)))
  try {
    return await startDeviceLane(projectId, workspace.files)
  } catch (e) {
    if (e instanceof DeviceDepsMissingError) {
      throw Object.assign(new Error("Device dependencies not ready."), { status: 503, reason: "deps_missing" })
    }
    if (e instanceof MetroPortBusyError) {
      throw Object.assign(new Error(e.message), { status: 409, reason: "port_busy" })
    }
    throw e
  }
}

export async function stopMetroLane(userId: string, projectId: string) {
  if (process.env.NODE_ENV === "production") {
    throw Object.assign(new Error("Not available."), { status: 404 })
  }
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  await stopDeviceLane()
  return { ok: true }
}

export async function getDeviceBuildStatus(userId: string, projectId: string, reqHost?: string, backendPort = 4000) {
  const [project] = await db
    .select({ currentVersion: projects.currentVersion })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  if (!build) return { status: "none" as const }

  const host = publicDeviceHost(reqHost, backendPort)
  // A row left "building" by a server restart has no process to finish it.
  const orphaned = build.status === "building" && !isDeviceBuildRunning(projectId)
  return {
    platform: build.platform,
    status: orphaned ? ("failed" as const) : build.status,
    error: orphaned ? "The build was interrupted because the server restarted. Build again." : build.error,
    // A hot bundle at the current version already carries the latest edits, even before the full build catches up.
    stale: build.status === "ready" && build.builtVersion !== project.currentVersion && getHot(projectId)?.version !== project.currentVersion,
    manifestUrl: build.status === "ready" ? `exp://${host}/api/device/${projectId}/manifest` : null,
  }
}

/** The files a device export of the stored doc ships. */
const storedFiles = (previewScreens: unknown) => withCurrentPlatform(workspaceFromDoc(readAppDoc(previewScreens))).files

/** Starts a build of the project's stored doc, as of `currentVersion`. */
function buildStoredProject(projectId: string, userId: string, project: { currentVersion: number; previewScreens: unknown }, platform: BuildPlatform) {
  return startDeviceBuild({ projectId, userId, currentVersion: project.currentVersion, platform, files: storedFiles(project.previewScreens) })
}

/** Projects this process already started a first build for (once is enough: after that the row exists). */
const started = new Set<string>()

const REFRESH_DEBOUNCE_MS = 150
const FULL_BUILD_IDLE_MS = 20_000

/** The hot path hands the phone only a new JS bundle; anything else changing (fonts, images, app.json) needs a full build for its assets and config. */
const isHotSafe = (file: string) => /\.(tsx?|jsx?)$/.test(file) || (file.endsWith(".json") && file !== "app.json" && file !== "package.json")

type Coalesced = { again: boolean; done: Promise<void> }
const hotRuns = new Map<string, Coalesced>()

/** One hot refresh per project at a time; a request made meanwhile runs once more afterwards with the then-latest state. */
function runHotRefresh(projectId: string): Promise<void> {
  const running = hotRuns.get(projectId)
  if (running) {
    running.again = true
    return running.done
  }
  const run: Coalesced = { again: false, done: Promise.resolve() }
  run.done = (async () => {
    try {
      do {
        run.again = false
        await refreshHotOnce(projectId)
      } while (run.again)
    } catch (e) {
      console.error("hot device update failed", projectId, e)
    } finally {
      hotRuns.delete(projectId)
    }
  })()
  hotRuns.set(projectId, run)
  return run.done
}

/** Writes the stored project's current files into its device export (only the ones that changed). */
async function syncStored(projectId: string, previewScreens: unknown) {
  const { files } = await withBackend(projectId, storedFiles(previewScreens))
  return syncExpoProject(projectId, files)
}

const loadBuildAndProject = (projectId: string) =>
  Promise.all([
    db.select({ userId: deviceBuilds.userId, platform: deviceBuilds.platform, builtVersion: deviceBuilds.builtVersion }).from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1),
    db.select({ userId: projects.userId, currentVersion: projects.currentVersion, previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1),
  ]).then(([[build], [project]]) => ({ build, project }))

async function refreshHotOnce(projectId: string) {
  const t0 = Date.now()
  const { build, project } = await loadBuildAndProject(projectId)
  if (!build || !project) return
  const { dir, changed } = await syncStored(projectId, project.previewScreens)
  if (changed.some((f) => !isHotSafe(f))) {
    // Assets or config changed: the full build carries them, and clears the hot bundle when it lands.
    if (!isDeviceBuildRunning(projectId)) await buildStoredProject(projectId, build.userId, project, build.platform)
    return
  }
  const hot = await refreshHot(projectId, dir, { platform: build.platform, version: project.currentVersion, expectChange: changed.length > 0 })
  logTiming(projectId, `device-hot ${build.platform}`, Date.now() - t0, `changed=${changed.length} bytes=${hot.bytes}`)
  scheduleFullBuild(projectId)
}

/** The hot bundle only lives in memory: once edits stop, a full build makes the same state durable (and survives a restart). */
const fullBuildTimers = new Map<string, NodeJS.Timeout>()
function scheduleFullBuild(projectId: string) {
  clearTimeout(fullBuildTimers.get(projectId))
  fullBuildTimers.set(
    projectId,
    setTimeout(() => {
      fullBuildTimers.delete(projectId)
      refreshStale(projectId).catch((e) => console.error("background device build failed to start", projectId, e))
    }, FULL_BUILD_IDLE_MS)
  )
}

/** Full-builds a project whose row exists but trails its current version. */
async function refreshStale(projectId: string) {
  if (isDeviceBuildRunning(projectId)) return
  const { build, project } = await loadBuildAndProject(projectId)
  if (build && project && build.builtVersion !== project.currentVersion) await buildStoredProject(projectId, build.userId, project, build.platform)
}

/** A phone just connected: get its project's Metro running and bundled so the first edit finds it warm. */
export async function primeHotBundle(projectId: string): Promise<void> {
  if (!getHot(projectId)) await runHotRefresh(projectId)
}

/**
 * After a project's files change (a run committed, a version was restored, a theme
 * switched, a backend connected): gets the change to the phone. A phone following the
 * project live gets a hot bundle within a second or so; otherwise a project that
 * already used phone preview just has its full build refreshed, and one that never did
 * gets a first build once it has screens, so its first QR is already there. Debounced so
 * a burst of commits is one update. Fire-and-forget: failures land on the build row or the log.
 */
export function refreshDeviceBuild(projectId: string): void {
  clearTimeout(refreshTimers.get(projectId))
  refreshTimers.set(
    projectId,
    setTimeout(() => {
      refreshTimers.delete(projectId)
      refreshNow(projectId).catch((e) => console.error("background device build failed to start", projectId, e))
    }, REFRESH_DEBOUNCE_MS)
  )
}
const refreshTimers = new Map<string, NodeJS.Timeout>()

async function refreshNow(projectId: string) {
  if (isHotActive(projectId)) return runHotRefresh(projectId)
  if (isDeviceBuildRunning(projectId)) return
  const { build, project } = await loadBuildAndProject(projectId)
  if (!project) return
  if (build) {
    if (build.builtVersion !== project.currentVersion) await buildStoredProject(projectId, build.userId, project, build.platform)
    return
  }
  if (!project.userId || started.has(projectId) || !readAppDoc(project.previewScreens).screens.some((s) => s.state === "ready")) return
  started.add(projectId)
  await buildStoredProject(projectId, project.userId, project, "android")
}

export async function triggerDeviceBuild(userId: string, projectId: string, platform: BuildPlatform, reqHost?: string) {
  const [project] = await db
    .select({ id: projects.id, name: projects.name, currentVersion: projects.currentVersion, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  try {
    await buildStoredProject(projectId, userId, project, platform)
    // The caller shows this as the build's state right away, so it must be the same shape GET returns.
    return await getDeviceBuildStatus(userId, projectId, reqHost)
  } catch (e) {
    if (e instanceof DeviceDepsMissingError) {
      throw Object.assign(new Error("Device dependencies not ready."), { status: 503, reason: "deps_missing" })
    }
    throw e
  }
}

export async function getPublicDeviceManifest(projectId: string, platform: DeviceManifestPlatform, reqHost?: string) {
  const [project] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  // A build only holds the platform it was made for; the phone's other one has nothing to serve.
  // A rebuild in progress keeps the previous build's files (s3Prefix is only replaced when it lands),
  // so a phone opening mid-build gets the last good app instead of "not found".
  const servable = build?.status === "ready" || build?.status === "building"
  if (!build || !servable || !build.s3Prefix || build.platform !== platform) return null

  const origin = publicDeviceOrigin(reqHost)
  const hot = getHot(projectId)
  const useHot = hot && hot.platform === platform && hot.version >= (build.builtVersion ?? 0)
  return await buildDeviceManifest({
    s3Prefix: build.s3Prefix,
    platform,
    projectId: project.id,
    projectName: project.name,
    hot: useHot ? { hash: hot.hash, url: `${origin.http}/api/device/${projectId}/bundle/${hot.hash}` } : undefined,
    liveUrl: `${origin.ws}/api/device/${projectId}/live`,
  })
}

/** The gzipped bundle a hot manifest points at; null once a newer one replaced it. */
export function getHotBundleFile(projectId: string, hash: string): Buffer | null {
  const hot = getHot(projectId)
  return hot?.hash === hash ? hot.gz : null
}


export async function stopDeviceBuild(userId: string, projectId: string, reqHost?: string) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  if (!(await cancelDeviceBuild(projectId))) {
    throw Object.assign(new Error("No build is running."), { status: 409, code: "not_running" })
  }
  return await getDeviceBuildStatus(userId, projectId, reqHost)
}
