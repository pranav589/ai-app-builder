import path from "node:path"
import { and, eq } from "drizzle-orm"
import { db, deviceBuilds, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { tendrilAppNeeded } from "@app/shared/app-project/prune"
import { DEVICE_ROOT, DeviceDepsMissingError, syncExpoProject } from "./export"
import { deviceLaneStatus, MetroPortBusyError, startDeviceLane, stopDeviceLane } from "./lane"
import { cancelDeviceBuild, isDeviceBuildRunning, startDeviceBuild } from "./build"
import { clearReleased, ensureMetro, hasRoomFor, isFollowed, isLive, isWarm, LivePreviewUnavailableError, markWarm, touchLive, wasReleased } from "./hot"
import { devPhoneHost, notifyPhones, type PhoneMessage } from "./phones"
import { joinQueue, nextInLine, queuePosition, type Waiter } from "./queue"
import { lanIPv4 } from "./lan"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { buildDeviceManifest, buildIdOf, buildDevDeviceManifest, devBundleUrl, usesReactCompiler, type DeviceManifestPlatform } from "./manifest"
import { openInTendrilLink } from "./tendril-app"
import type { BuildPlatform } from "@app/shared/api-types"
import { withBackend } from "@/lib/app-project/with-backend"
import { storeOnlyPackages } from "@/lib/packages/location"
import { withPackageFiles } from "@/lib/packages/packages.service"
import { isProjectOpen, publishProjectStatus } from "../http/project-events"
import { logTiming } from "@/lib/timing"
import { workspaceFromDoc } from "../verify/workspace"
import { withCurrentPlatform } from "../agent/verify-glue"

export function publicDeviceHost(reqHost?: string, backendPort = 4000): string {
  if (process.env.NODE_ENV === "production") return reqHost || "localhost:4000"
  return `${lanIPv4() ?? "localhost"}:${backendPort}`
}

/** Where a phone reaches this server over HTTP and over the live socket: plain on the LAN in dev, TLS in production. */
function publicDeviceOrigin(reqHost?: string, backendPort?: number) {
  const secure = process.env.NODE_ENV === "production"
  const host = publicDeviceHost(reqHost, backendPort)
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

  // Packages with native code no preview app has: the phone runs a stand-in for them (withPackageFiles), the dialog says so.
  const storeOnly = storeOnlyPackages(storedFiles(project.previewScreens))
  const native = storeOnly.length ? { storeOnly } : {}

  const host = publicDeviceHost(reqHost, backendPort)
  // The dialog showing this is open, so a scan is likely next. Started even with no build yet: the live preview is
  // what a scan opens, and it is usually ready long before the first production build is. With no slot free it waits in
  // line, and each later request says the dialog is still open.
  if (!recentlyFailedToStart(projectId) && hasReadyScreen(project.previewScreens) && !wasReleased(projectId)) {
    requestLivePreview({ projectId, reqHost, platform: build?.platform ?? "android" })
  }
  const position = queuePosition(projectId)
  const preparing = isLive(projectId) ? [...(compiling.get(projectId) ?? [])] : []
  const waiting = { ...(position && { queuePosition: position }), ...(wasReleased(projectId) && { released: true }), ...(preparing.length && { preparing }) }
  // A warm live preview is what the manifest route serves first, so its QR is good before any build is ready.
  const liveUrl = isWarm(projectId) ? `exp://${host}/api/device/${projectId}/manifest` : null
  // An app Expo Go can't run: an Android phone scans a page that opens (or gets) the Tendril app instead.
  const tendrilApp = opensInTendrilApp(project.previewScreens) && { tendrilAppUrl: `${publicDeviceOrigin(reqHost, backendPort).http}/api/device/${projectId}/open` }
  if (!build) return liveUrl ? { status: "none" as const, live: true, manifestUrl: liveUrl, ...tendrilApp, ...native } : { status: "none" as const, ...waiting, ...tendrilApp, ...native }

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
    ...waiting,
    ...tendrilApp,
    ...native,
  }
}

/** Asks for a live preview again after the project's made way for another one; same answer as getDeviceBuildStatus. */
export async function resumeLivePreview(userId: string, projectId: string, reqHost?: string) {
  // Answers null for someone else's project, which must not be resumed.
  if (!(await getDeviceBuildStatus(userId, projectId, reqHost))) return null
  clearReleased(projectId)
  return getDeviceBuildStatus(userId, projectId, reqHost)
}

/** Gets the project a live preview: now if there is room, otherwise when its turn comes. */
function requestLivePreview(waiter: Waiter) {
  if (isLive(waiter.projectId)) return
  clearReleased(waiter.projectId)
  joinQueue(waiter)
  admitWaiting()
}

/** Starts live previews for the projects waiting in line, for as long as there is room. */
function admitWaiting() {
  for (let next = nextInLine(); next && hasRoomFor(next.projectId); next = nextInLine()) {
    const { projectId } = next
    // Takes the slot (and leaves the line) before its first await.
    warmLivePreview(next).catch((e) => {
      failedToStart.set(projectId, Date.now())
      console.error("live device preview failed to start", projectId, e)
      publishProjectStatus(projectId, "device_builds")
    })
  }
}
// A slot also frees up by time passing (an idle project), which nothing announces.
setInterval(admitWaiting, 5000).unref()

/** Nothing can run on a phone until a screen has been built: there are no app files to bundle before that. */
const hasReadyScreen = (previewScreens: unknown) => readAppDoc(previewScreens).screens.some((s) => s.state === "ready")

const tendrilAppFor = (previewScreens: unknown) => {
  const { files, packages } = workspaceFromDoc(readAppDoc(previewScreens))
  return tendrilAppNeeded(files, packages, releasedPackages())
}
const opensInTendrilApp = (previewScreens: unknown) => tendrilAppFor(previewScreens) > 0

/** The files a device export of the stored doc ships. */
const storedFiles = (previewScreens: unknown) => withCurrentPlatform(workspaceFromDoc(readAppDoc(previewScreens))).files

/** Projects changed without a new version (a theme switch) since their last build, which the version numbers can't show. */
const changedInPlace = new Set<string>()
const isStale = (projectId: string, build: { builtVersion: number | null }, project: { currentVersion: number }) =>
  build.builtVersion !== project.currentVersion || changedInPlace.has(projectId)

/** Starts a build of the project's stored doc, as of `currentVersion`. */
function buildStoredProject(projectId: string, userId: string, project: { currentVersion: number; previewScreens: unknown }, platform: BuildPlatform) {
  // A running build read the files before this; it doesn't count (startDeviceBuild does nothing then).
  if (!isDeviceBuildRunning(projectId)) changedInPlace.delete(projectId)
  const files = storedFiles(project.previewScreens)
  return startDeviceBuild({ projectId, userId, currentVersion: project.currentVersion, platform, files })
}

/** Projects this process already started a first build for (once is enough: after that the row exists). */
const started = new Set<string>()

const REFRESH_DEBOUNCE_MS = 150
const FULL_BUILD_IDLE_MS = 20_000

/** Where the phone reaches the project's Metro through this server (metro-proxy.ts). */
const metroBase = (origin: { http: string }, projectId: string) => `${origin.http}/api/device/${projectId}/metro`

const syncs = new Map<string, Promise<unknown>>()

/**
 * Writes the stored project's current files into its device export (only the ones that changed). One at a time per
 * project, each reading the project when its turn comes, so a slow earlier one can't put older files back.
 */
function syncStored(projectId: string): Promise<{ changed: string[] }> {
  const run = (syncs.get(projectId) ?? Promise.resolve()).then(async () => {
    const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
    if (!project) throw Object.assign(new Error("Project not found."), { status: 404 })
    const { files } = await withBackend(projectId, storedFiles(project.previewScreens))
    return syncExpoProject(projectId, await withPackageFiles(files))
  })
  const settled = run.catch(() => {}).then(() => {
    if (syncs.get(projectId) === settled) syncs.delete(projectId)
  })
  syncs.set(projectId, settled)
  return run
}

/**
 * The project's live Metro (hot.ts), started on its latest files if it isn't running. A running one
 * needs no sync here: every edit already writes its export (syncLive). Throws when the project
 * doesn't exist, Metro can't start, or there is no room for it (LivePreviewUnavailableError).
 */
async function startLivePreview(projectId: string, origin: { http: string }): Promise<{ port: number; dir: string }> {
  const dir = path.join(DEVICE_ROOT, projectId)
  return { port: await ensureMetro(projectId, dir, metroBase(origin, projectId), () => syncStored(projectId)), dir }
}

/** startLivePreview for a phone's request: alone, a phone can't start one for a project whose page is closed. */
async function livePreviewForPhone(projectId: string, origin: { http: string }) {
  if (!isLive(projectId) && !isProjectOpen(projectId)) throw new LivePreviewUnavailableError()
  return startLivePreview(projectId, origin)
}

/** For the proxies: the port of the project's live Metro, as reached from `reqHost`. */
export async function liveMetroPort(projectId: string, reqHost?: string): Promise<number> {
  return (await livePreviewForPhone(projectId, publicDeviceOrigin(reqHost))).port
}

/**
 * The phone types whose bundle a starting live preview is still compiling. A phone that scans meanwhile gets the live
 * preview's manifest and then sits on a blank screen until the bundle exists (minutes on a busy server), so the dialog
 * holds its QR back for these.
 */
const compiling = new Map<string, Set<DeviceManifestPlatform>>()

/** Starts the project's Metro and has it build the bundle a phone will ask for, so the scan waits for neither. */
async function warmLivePreview({ projectId, reqHost, platform }: Waiter) {
  const other = platform === "ios" ? "android" : "ios"
  const pending = new Set<DeviceManifestPlatform>([platform, other])
  compiling.set(projectId, pending)
  try {
    await buildLiveBundles({ projectId, reqHost, platform }, other, pending)
  } finally {
    // A later start of the same project has its own set.
    if (compiling.get(projectId) === pending) compiling.delete(projectId)
    publishProjectStatus(projectId, "device_builds")
  }
}

async function buildLiveBundles({ projectId, reqHost, platform }: Waiter, other: DeviceManifestPlatform, pending: Set<DeviceManifestPlatform>) {
  const t0 = Date.now()
  const { port, dir } = await startLivePreview(projectId, publicDeviceOrigin(reqHost))
  // Metro keys a build by path and options, not host: the phone's request through the proxy reuses this one.
  const build = async (p: DeviceManifestPlatform) => {
    const res = await fetch(devBundleUrl(`http://127.0.0.1:${port}`, p, usesReactCompiler(dir)))
    await res.arrayBuffer()
    return res
  }
  const res = await build(platform)
  pending.delete(platform)
  if (res.ok) {
    markWarm(projectId)
    // No build row changed, so the database sends nothing: tell the open dialog its QR link exists now.
    publishProjectStatus(projectId, "device_builds")
    // A phone still showing the app from a Metro that has since stopped: React Native doesn't reconnect Fast Refresh.
    if (!isFollowed(projectId)) notifyPhones(projectId, { type: "reload" })
  }
  logTiming(projectId, `device-live warm ${platform}`, Date.now() - t0, `status=${res.status}`)
  if (!res.ok) return
  // The QR opens on either kind of phone, and nothing says which one will scan it. A failure here only means that
  // phone waits for its own bundle.
  const t1 = Date.now()
  await build(other).then(
    (r) => logTiming(projectId, `device-live warm ${other}`, Date.now() - t1, `status=${r.status}`),
    (e) => console.warn("warming the other platform's bundle failed", projectId, e)
  )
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
 * every connected phone. App config is only read when the app loads, so a change there reloads it, and so does a
 * phone whose Fast Refresh socket was lost (it only reconnects by loading again).
 */
async function syncLiveOnce(projectId: string) {
  const t0 = Date.now()
  touchLive(projectId)
  const { changed } = await syncStored(projectId)
  const configChanged = changed.includes("app.json") || changed.includes("package.json")
  // Until the first bundle is built, the phone is told to reload when it is (warmLivePreview).
  if (configChanged || (isWarm(projectId) && !isFollowed(projectId))) notifyPhones(projectId, { type: "reload" })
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
  // The running build started before this change: look again once it's had time to finish.
  if (isDeviceBuildRunning(projectId)) return scheduleFullBuild(projectId)
  const { build, project } = await loadBuildAndProject(projectId)
  if (build && project && isStale(projectId, build, project)) await buildStoredProject(projectId, build.userId, project, build.platform)
}

/**
 * After a project's files change (a run committed, a version was restored, a theme
 * switched, a backend connected): gets the change to the phone. A project with a live
 * Metro gets it by Fast Refresh within a second or so. One whose Metro stopped while a phone still has the app open
 * asks for a new one, and the phone reloads into it. Otherwise (and meanwhile) a project that
 * already used phone preview just has its full build refreshed, and one that never did
 * gets a first build once it has screens, so its first QR is already there. Debounced so
 * a burst of commits is one update. Fire-and-forget: failures land on the build row or the log.
 * `inPlace`: the change made no new version.
 */
export function refreshDeviceBuild(projectId: string, { inPlace = false } = {}): void {
  if (inPlace) changedInPlace.add(projectId)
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
  const { build, project } = await loadBuildAndProject(projectId)
  if (!project) return
  const devHost = devPhoneHost(projectId)
  if (devHost && isProjectOpen(projectId) && hasReadyScreen(project.previewScreens)) requestLivePreview({ projectId, reqHost: devHost, platform: build?.platform ?? "android" })
  if (isDeviceBuildRunning(projectId)) return scheduleFullBuild(projectId)
  if (build) {
    if (isStale(projectId, build, project)) await buildStoredProject(projectId, build.userId, project, build.platform)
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

/**
 * What a phone that just connected missed while it was away: null when it is up to date. `have` is the newest build it
 * knows of; `again` is set when it lost an earlier connection.
 */
export async function catchUpMessage(projectId: string, phone: { have: string; dev: boolean; again: boolean }): Promise<PhoneMessage | null> {
  // Fast Refresh went with the old connection and only comes back by loading again. Never on a first connect: the
  // app just loaded, and its Fast Refresh socket may be a moment behind this one.
  if (phone.dev && phone.again && isLive(projectId) && !isFollowed(projectId)) return { type: "reload" }
  const [build] = await db.select({ s3Prefix: deviceBuilds.s3Prefix }).from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  const id = build?.s3Prefix ? buildIdOf(build.s3Prefix) : null
  return id && id !== phone.have ? { type: "build", id, live: isLive(projectId) } : null
}

/** The live preview's development manifest, or the last production build's when the live preview can't start. */
export async function getPublicDeviceManifest(projectId: string, platform: DeviceManifestPlatform, reqHost?: string) {
  const [project] = await db.select({ id: projects.id, name: projects.name, previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null

  const origin = publicDeviceOrigin(reqHost)
  const liveUrl = `${origin.ws}/api/device/${projectId}/live`
  const errorsUrl = `${origin.http}/api/device/${projectId}/errors`
  // There is no Tendril app for iPhone yet: Expo Go there runs what it can.
  const tendrilApp = platform === "android" ? tendrilAppFor(project.previewScreens) : 0
  try {
    const { dir } = await livePreviewForPhone(projectId, origin)
    const manifest = buildDevDeviceManifest({ projectDir: dir, platform, projectId, projectName: project.name, host: publicDeviceHost(reqHost), metroBase: metroBase(origin, projectId), liveUrl: `${liveUrl}?dev=1`, errorsUrl, tendrilApp })
    return { manifest, live: true }
  } catch (e) {
    if (e instanceof LivePreviewUnavailableError) logTiming(projectId, "device-live unavailable", 0, "serving the last build")
    else console.error("live device preview unavailable, serving the last build", projectId, e)
  }

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  // A build only holds the platform it was made for; the phone's other one has nothing to serve.
  // A rebuild in progress keeps the previous build's files (s3Prefix is only replaced when it lands),
  // so a phone opening mid-build gets the last good app instead of "not found".
  const servable = build?.status === "ready" || build?.status === "building"
  if (!build || !servable || !build.s3Prefix || build.platform !== platform) return null
  const manifest = await buildDeviceManifest({ s3Prefix: build.s3Prefix, platform, projectId: project.id, projectName: project.name, liveUrl, errorsUrl, tendrilApp })
  return manifest && { manifest, live: false }
}

/** What the page behind the Tendril app's QR code needs, or null for an unknown project. */
export async function getOpenPage(projectId: string, reqHost?: string) {
  const [project] = await db.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null
  const base = `${publicDeviceOrigin(reqHost).http}/api/device`
  return { name: project.name, openUrl: openInTendrilLink(`${base}/${projectId}/manifest`, `${base}/${projectId}/open?missing=1`), downloadUrl: `${base}/tendril-app` }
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
