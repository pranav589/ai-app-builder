import { and, eq } from "drizzle-orm"
import { db, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { tendrilAppNeeded } from "@app/shared/app-project/prune"
import { loadedPhones, type Phone } from "./phones"
import { lanIPv4 } from "./lan"
import { releasedPackages } from "@/lib/native-releases/catalog"
import { buildRuntimeDeviceManifest, type DeviceManifestPlatform } from "./manifest"
import { readyRuntime, type RuntimePlatform } from "./runtime/build"
import { remember, updateFrom } from "./runtime/live"
import { missingImports, projectModules, type ModuleMap } from "./runtime/modules"
import { openInTendrilLink } from "./tendril-app"
import type { FileMap } from "@app/shared/verify/types"
import { withBackend } from "@/lib/app-project/with-backend"
import { storeOnlyPackages } from "@/lib/packages/location"
import { withPackageFiles } from "@/lib/packages/packages.service"
import { logTiming } from "@/lib/timing"
import { workspaceFromDoc } from "../verify/workspace"
import { withCurrentPlatform } from "../agent/verify-glue"
import { traceSpan } from "../tracing/context"

export function publicDeviceHost(reqHost?: string): string {
  if (process.env.NODE_ENV === "production") return reqHost || "localhost:4000"
  // This server's own port: a second dev server on another PORT must not send phones to the first.
  return `${lanIPv4() ?? "localhost"}:${process.env.PORT || 4000}`
}

/** Where a phone reaches this server over HTTP and over the live socket: plain on the LAN in dev, TLS in production. */
function publicDeviceOrigin(reqHost?: string) {
  const secure = process.env.NODE_ENV === "production"
  const host = publicDeviceHost(reqHost)
  return { http: `${secure ? "https" : "http"}://${host}`, ws: `${secure ? "wss" : "ws"}://${host}` }
}

/** Nothing can run on a phone until a screen has been built: there are no app files before that. */
const hasReadyScreen = (previewScreens: unknown) => readAppDoc(previewScreens).screens.some((s) => s.state === "ready")

/** The oldest Tendril app that can run the project; 0 when Expo Go can. */
const tendrilAppFor = (previewScreens: unknown) => {
  const { files, packages } = workspaceFromDoc(readAppDoc(previewScreens))
  return tendrilAppNeeded(files, packages, releasedPackages())
}

/** The files the stored doc ships to a phone, before its backend and package bundles are added. */
const storedFiles = (previewScreens: unknown) => withCurrentPlatform(workspaceFromDoc(readAppDoc(previewScreens))).files

/** What the phone-preview dialog shows: the QR's link, or why there is none yet. */
export async function getDevicePreview(userId: string, projectId: string, reqHost?: string) {
  const [project] = await db
    .select({ previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)
  if (!project) return null

  // Packages with native code no preview app has: the phone runs a stand-in for them (withPackageFiles), the dialog says so.
  const storeOnly = storeOnlyPackages(storedFiles(project.previewScreens))
  const origin = publicDeviceOrigin(reqHost)
  // An app Expo Go can't run: an Android phone scans a page that opens (or gets) the Tendril app instead.
  const tendrilAppUrl = tendrilAppFor(project.previewScreens) > 0 ? `${origin.http}/api/device/${projectId}/open` : undefined
  const reason = !hasReadyScreen(project.previewScreens) ? ("no_screens" as const) : !readyRuntime() ? ("no_runtime" as const) : undefined
  return {
    manifestUrl: reason ? null : `exp://${publicDeviceHost(reqHost)}/api/device/${projectId}/manifest`,
    ...(reason && { reason }),
    ...(tendrilAppUrl && { tendrilAppUrl }),
    ...(storeOnly.length && { storeOnly }),
  }
}

/** The stored project's files as a phone runs them: with its backend's client and the bundles of its added packages. */
async function phoneFiles(projectId: string): Promise<{ files: FileMap; name: string; previewScreens: unknown } | null> {
  const [project] = await db.select({ name: projects.name, previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null
  const { files } = await withBackend(projectId, storedFiles(project.previewScreens))
  return { ...project, files: await withPackageFiles(files) }
}

/** The project's code for one platform, as of now, and the revision that names it (runtime/live.ts). */
async function currentRevision(projectId: string, files: FileMap, platform: RuntimePlatform): Promise<{ rev: string; modules: ModuleMap }> {
  const modules = await projectModules(files, platform)
  return { rev: remember(projectId, platform, modules, files["app.json"]), modules }
}

/** The project's code for a phone on the runtime (GET /api/device/:id/modules), or null for an unknown project. */
export async function getRuntimeModules(projectId: string, platform: RuntimePlatform): Promise<{ rev: string; modules: ModuleMap } | null> {
  const found = await phoneFiles(projectId)
  if (!found) return null
  const current = await currentRevision(projectId, found.files, platform)
  // The runtime throws on these when the phone requires them: worth knowing which packages it should hold.
  const missing = missingImports(current.modules)
  if (missing.length) logTiming(projectId, "device-runtime missing", 0, `imports=${missing.join(",")}`)
  return current
}

/** Sends the phone what takes it from its revision to `to`, and notes it has that now (or will load afresh). */
function bringUpToDate(projectId: string, phone: Phone, to: string) {
  const message = phone.rev && updateFrom(projectId, phone.platform, phone.rev, to)
  if (!message) return
  phone.send(message)
  phone.rev = message.type === "modules" ? message.rev : undefined
}

/**
 * Updates to one project's phones, one at a time: each reads the project when its turn comes, so a slow earlier one
 * can't send a phone older code after a newer one.
 */
const updates = new Map<string, Promise<void>>()
function inTurn(projectId: string, update: () => Promise<void>): Promise<void> {
  const run = (updates.get(projectId) ?? Promise.resolve()).then(update)
  const settled = run.catch(() => {})
  updates.set(projectId, settled)
  settled.then(() => updates.get(projectId) === settled && updates.delete(projectId))
  return run
}

/** A phone said which revision it has (when it connects, and after it loads): sends it what changed since. */
export function catchUpPhone(projectId: string, phone: Phone): Promise<void> {
  return inTurn(projectId, async () => {
    const found = await phoneFiles(projectId)
    if (found) bringUpToDate(projectId, phone, (await currentRevision(projectId, found.files, phone.platform)).rev)
  })
}

const UPDATE_DEBOUNCE_MS = 150
const updateTimers = new Map<string, NodeJS.Timeout>()

/**
 * After a project's files change (a run committed, a version was restored, a theme switched, a backend connected):
 * sends each phone that has the project open the modules that changed, which it swaps in place. Debounced so a burst of
 * commits is one update. Fire-and-forget: failures only reach the log.
 */
export function updatePhones(projectId: string): void {
  clearTimeout(updateTimers.get(projectId))
  updateTimers.set(
    projectId,
    setTimeout(() => {
      updateTimers.delete(projectId)
      const t0 = Date.now()
      inTurn(projectId, async () => {
        const phones = loadedPhones(projectId)
        if (!phones.length) return
        await traceSpan("step", "update phones", async () => {
          const found = await phoneFiles(projectId)
          if (!found) return
          const revs = new Map<RuntimePlatform, string>()
          for (const phone of phones) {
            const rev = revs.get(phone.platform) ?? (await currentRevision(projectId, found.files, phone.platform)).rev
            revs.set(phone.platform, rev)
            bringUpToDate(projectId, phone, rev)
          }
        }, { phones: phones.length })
        logTiming(projectId, "device-runtime push", Date.now() - t0, `phones=${phones.length}`)
      }).catch((e) => console.error("updating phones failed", projectId, e))
    }, UPDATE_DEBOUNCE_MS)
  )
}

/** The manifest a phone loads the project with, or null when there is nothing to run (or no runtime to run it on). */
export async function getPublicDeviceManifest(projectId: string, platform: DeviceManifestPlatform, reqHost?: string) {
  const runtime = readyRuntime()
  if (!runtime) return null
  const found = await phoneFiles(projectId)
  if (!found || !hasReadyScreen(found.previewScreens)) return null
  const origin = publicDeviceOrigin(reqHost)
  return buildRuntimeDeviceManifest({
    appJson: found.files["app.json"] ?? "{}",
    platform,
    projectId,
    projectName: found.name,
    runtime,
    runtimeBase: `${origin.http}/api/device/runtime`,
    modulesUrl: `${origin.http}/api/device/${projectId}/modules?platform=${platform}`,
    liveUrl: `${origin.ws}/api/device/${projectId}/live?runtime=${platform}`,
    errorsUrl: `${origin.http}/api/device/${projectId}/errors`,
    // There is no Tendril app for iPhone yet: Expo Go there runs what it can.
    tendrilApp: platform === "android" ? tendrilAppFor(found.previewScreens) : 0,
  })
}

/** What the page behind the Tendril app's QR code needs, or null for an unknown project. */
export async function getOpenPage(projectId: string, reqHost?: string) {
  const [project] = await db.select({ name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null
  const base = `${publicDeviceOrigin(reqHost).http}/api/device`
  return { name: project.name, openUrl: openInTendrilLink(`${base}/${projectId}/manifest`, `${base}/${projectId}/open?missing=1`), downloadUrl: `${base}/tendril-app` }
}
