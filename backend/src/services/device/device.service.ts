import path from "node:path"
import { and, eq } from "drizzle-orm"
import { db, deviceBuilds, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { DEVICE_ROOT, DeviceDepsMissingError, syncExpoProject } from "./export"
import { deviceLaneStatus, MetroPortBusyError, startDeviceLane, stopDeviceLane } from "./lane"
import { cancelDeviceBuild, isDeviceBuildRunning, startDeviceBuild } from "./build"
import { ensureMetro, isLive, isWarm, LivePreviewBusyError, markWarm, notifyPhones } from "./hot"
import { lanIPv4 } from "./lan"
import { buildDeviceManifest, buildDevDeviceManifest, devBundleUrl, usesReactCompiler, type DeviceManifestPlatform } from "./manifest"
import type { BuildPlatform } from "@app/shared/api-types"
import { withBackend } from "@/lib/app-project/with-backend"
import { publishProjectStatus } from "../http/project-events"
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

// The dialog polls while it has no QR, so a start that fails (missing deps, Metro error) is not retried on every poll.
const START_RETRY_MS = 30_000
const failedToStart = new Map<string, number>()
const recentlyFailedToStart = (projectId: string) => Date.now() - (failedToStart.get(projectId) ?? 0) < START_RETRY_MS

export async function getDeviceBuildStatus(userId: string, projectId: string, reqHost?: string, backendPort = 4000) {
  const [project] = await db
    .select({ currentVersion: projects.currentVersion, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)

  const host = publicDeviceHost(reqHost, backendPort)
  // The dialog showing this is open, so a scan is likely next. Started even with no build yet: the live preview is
  // what a scan opens, and it is usually ready long before the first production build is.
  if (!isLive(projectId) && !recentlyFailedToStart(projectId) && hasReadyScreen(project.previewScreens)) {
    warmLivePreview(projectId, reqHost, build?.platform ?? "android").catch((e) => {
      // Busy is expected under load (the phone gets the last build), and this runs on every status poll.
      if (e instanceof LivePreviewBusyError) return
      failedToStart.set(projectId, Date.now())
      console.error("live device preview failed to start", projectId, e)
    })
  }
  // A warm live preview is what the manifest route serves first, so its QR is good before any build is ready.
  const liveUrl = isWarm(projectId) ? `exp://${host}/api/device/${projectId}/manifest` : null
  if (!build) return liveUrl ? { status: "none" as const, live: true, manifestUrl: liveUrl } : { status: "none" as const }

  // A row left "building" by a server restart has no process to finish it.
  const orphaned = build.status === "building" && !isDeviceBuildRunning(projectId)
  return {
    platform: build.platform,
    status: orphaned ? ("failed" as const) : build.status,
    error: orphaned ? "The build was interrupted because the server restarted. Build again." : build.error,
    // A phone on the live preview gets every edit as it lands, so an older build only matters without one.
    stale: build.status === "ready" && build.builtVersion !== project.currentVersion && !isLive(projectId),
    // Whether the live preview (Fast Refresh) is running: a phone on it needs no reopening after an edit.
    live: isLive(projectId),
    manifestUrl: liveUrl ?? (build.status === "ready" ? `exp://${host}/api/device/${projectId}/manifest` : null),
  }
}

/** Nothing can run on a phone until a screen has been built: there are no app files to bundle before that. */
const hasReadyScreen = (previewScreens: unknown) => readAppDoc(previewScreens).screens.some((s) => s.state === "ready")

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

/** Where the phone reaches the project's Metro through this server (metro-proxy.ts). */
const metroBase = (origin: { http: string }, projectId: string) => `${origin.http}/api/device/${projectId}/metro`

/** Writes the stored project's current files into its device export (only the ones that changed). */
async function syncStored(projectId: string, previewScreens: unknown) {
  const { files } = await withBackend(projectId, storedFiles(previewScreens))
  return syncExpoProject(projectId, files)
}

/**
 * The project's live Metro (hot.ts), started on its latest files if it isn't running. A running one
 * needs no sync here: every edit already writes its export (syncLive). Throws when the project
 * doesn't exist or Metro can't start.
 */
async function startLivePreview(projectId: string, origin: { http: string }): Promise<{ port: number; dir: string }> {
  let dir = path.join(DEVICE_ROOT, projectId)
  if (!isLive(projectId)) {
    const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
    if (!project) throw Object.assign(new Error("Project not found."), { status: 404 })
    dir = (await syncStored(projectId, project.previewScreens)).dir
  }
  return { port: await ensureMetro(projectId, dir, metroBase(origin, projectId)), dir }
}

/** For the proxies: the port of the project's live Metro, as reached from `reqHost`. */
export async function liveMetroPort(projectId: string, reqHost?: string): Promise<number> {
  return (await startLivePreview(projectId, publicDeviceOrigin(reqHost))).port
}

/** Starts the project's Metro and has it build the bundle a phone will ask for, so the scan waits for neither. */
async function warmLivePreview(projectId: string, reqHost: string | undefined, platform: BuildPlatform) {
  const t0 = Date.now()
  const { port, dir } = await startLivePreview(projectId, publicDeviceOrigin(reqHost))
  // Metro keys a build by path and options, not host: the phone's request through the proxy reuses this one.
  const res = await fetch(devBundleUrl(`http://127.0.0.1:${port}`, platform, usesReactCompiler(dir)))
  await res.arrayBuffer()
  if (res.ok) {
    markWarm(projectId)
    // No build row changed, so the database sends nothing: tell the open dialog its QR link exists now.
    publishProjectStatus(projectId, "device_builds")
  }
  logTiming(projectId, `device-live warm ${platform}`, Date.now() - t0, `status=${res.status}`)
}

type Coalesced = { again: boolean; done: Promise<void> }
const liveSyncs = new Map<string, Coalesced>()

/** One sync per project at a time; a request made meanwhile runs once more afterwards with the then-latest state. */
function syncLive(projectId: string): Promise<void> {
  const running = liveSyncs.get(projectId)
  if (running) {
    running.again = true
    return running.done
  }
  const run: Coalesced = { again: false, done: Promise.resolve() }
  run.done = (async () => {
    try {
      do {
        run.again = false
        await syncLiveOnce(projectId)
      } while (run.again)
    } catch (e) {
      console.error("live device update failed", projectId, e)
    } finally {
      liveSyncs.delete(projectId)
    }
  })()
  liveSyncs.set(projectId, run)
  return run.done
}

/**
 * Writing the files is the whole update: Metro's watcher turns them into a Fast Refresh update on
 * every connected phone. App config is only read when the app loads, so a change there reloads it.
 */
async function syncLiveOnce(projectId: string) {
  const t0 = Date.now()
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return
  const { changed } = await syncStored(projectId, project.previewScreens)
  if (changed.includes("app.json") || changed.includes("package.json")) notifyPhones(projectId, { type: "reload" })
  logTiming(projectId, "device-live sync", Date.now() - t0, `changed=${changed.length}`)
  scheduleFullBuild(projectId)
}

const loadBuildAndProject = (projectId: string) =>
  Promise.all([
    db.select({ userId: deviceBuilds.userId, platform: deviceBuilds.platform, builtVersion: deviceBuilds.builtVersion }).from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1),
    db.select({ userId: projects.userId, currentVersion: projects.currentVersion, previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1),
  ]).then(([[build], [project]]) => ({ build, project }))

/** Once edits stop, a full build keeps the production fallback (served when the live preview can't start) current. */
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

/**
 * After a project's files change (a run committed, a version was restored, a theme
 * switched, a backend connected): gets the change to the phone. A project with a live
 * Metro gets it by Fast Refresh within a second or so; otherwise a project that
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
  if (isLive(projectId)) return syncLive(projectId)
  if (isDeviceBuildRunning(projectId)) return
  const { build, project } = await loadBuildAndProject(projectId)
  if (!project) return
  if (build) {
    if (build.builtVersion !== project.currentVersion) await buildStoredProject(projectId, build.userId, project, build.platform)
    return
  }
  if (!project.userId || started.has(projectId) || !hasReadyScreen(project.previewScreens)) return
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
  if (!hasReadyScreen(project.previewScreens)) {
    throw Object.assign(new Error("Your app has no screens yet. Once the build finishes you can test it on your phone."), { status: 409, reason: "no_screens" })
  }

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

/** The live preview's development manifest, or the last production build's when the live preview can't start. */
export async function getPublicDeviceManifest(projectId: string, platform: DeviceManifestPlatform, reqHost?: string) {
  const [project] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null

  const origin = publicDeviceOrigin(reqHost)
  const liveUrl = `${origin.ws}/api/device/${projectId}/live`
  const errorsUrl = `${origin.http}/api/device/${projectId}/errors`
  try {
    const { dir } = await startLivePreview(projectId, origin)
    const manifest = buildDevDeviceManifest({ projectDir: dir, platform, projectId, projectName: project.name, host: publicDeviceHost(reqHost), metroBase: metroBase(origin, projectId), liveUrl, errorsUrl })
    return { ...manifest, live: true }
  } catch (e) {
    if (e instanceof LivePreviewBusyError) logTiming(projectId, "device-live busy", 0, "serving the last build")
    else console.error("live device preview unavailable, serving the last build", projectId, e)
  }

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  // A build only holds the platform it was made for; the phone's other one has nothing to serve.
  // A rebuild in progress keeps the previous build's files (s3Prefix is only replaced when it lands),
  // so a phone opening mid-build gets the last good app instead of "not found".
  const servable = build?.status === "ready" || build?.status === "building"
  if (!build || !servable || !build.s3Prefix || build.platform !== platform) return null
  const manifest = await buildDeviceManifest({ s3Prefix: build.s3Prefix, platform, projectId: project.id, projectName: project.name, liveUrl, errorsUrl })
  return manifest && { ...manifest, live: false }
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
