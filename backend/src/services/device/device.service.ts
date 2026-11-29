import { and, eq } from "drizzle-orm"
import { db, deviceBuilds, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { DeviceDepsMissingError } from "./export"
import { deviceLaneStatus, MetroPortBusyError, startDeviceLane, stopDeviceLane } from "./lane"
import { cancelDeviceBuild, isDeviceBuildRunning, startDeviceBuild, warmDeviceExport } from "./build"
import { lanIPv4 } from "./lan"
import { buildDeviceManifest, type DeviceManifestPlatform } from "./manifest"
import type { BuildPlatform } from "@app/shared/api-types"
import { workspaceFromDoc } from "../verify/workspace"
import { withCurrentPlatform } from "../agent/verify-glue"

export function publicDeviceHost(reqHost?: string, backendPort = 4000): string {
  if (process.env.NODE_ENV === "production") return reqHost || "localhost:4000"
  return `${lanIPv4() ?? "localhost"}:${backendPort}`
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
    stale: build.status === "ready" && build.builtVersion !== project.currentVersion,
    manifestUrl: build.status === "ready" ? `exp://${host}/api/device/${projectId}/manifest` : null,
  }
}

/** The files a device export of the stored doc ships. */
const storedFiles = (previewScreens: unknown) => withCurrentPlatform(workspaceFromDoc(readAppDoc(previewScreens))).files

/** Starts a build of the project's stored doc, as of `currentVersion`. */
function buildStoredProject(projectId: string, userId: string, project: { currentVersion: number; previewScreens: unknown }, platform: BuildPlatform) {
  return startDeviceBuild({ projectId, userId, currentVersion: project.currentVersion, platform, files: storedFiles(project.previewScreens) })
}

/** Projects this process already warmed Metro for (once is enough: the caches outlive the export). */
const warmed = new Set<string>()

/**
 * After a run commits a new version: rebuilds the phone bundle in the
 * background for a project whose phone preview is in use (it already has a
 * build), so the QR dialog opens on a current build instead of a stale one,
 * and Metro's caches for this project stay warm (a cold first export is
 * ~60 s, a warm one a few seconds). A project that hasn't used the phone
 * preview yet gets one throwaway warm-up export instead, once it has built
 * screens. Fire-and-forget: failures land on the build row.
 */
export async function refreshDeviceBuild(projectId: string): Promise<void> {
  try {
    if (isDeviceBuildRunning(projectId)) return
    const [build] = await db
      .select({ userId: deviceBuilds.userId, platform: deviceBuilds.platform, builtVersion: deviceBuilds.builtVersion })
      .from(deviceBuilds)
      .where(eq(deviceBuilds.projectId, projectId))
      .limit(1)
    if (!build && warmed.has(projectId)) return
    const [project] = await db.select({ currentVersion: projects.currentVersion, previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
    if (!project) return
    if (!build) {
      // Phone preview not used yet: warm Metro so its first QR code isn't a cold ~60 s export.
      if (!readAppDoc(project.previewScreens).screens.some((s) => s.state === "ready")) return
      warmed.add(projectId)
      warmDeviceExport(projectId, storedFiles(project.previewScreens))
      return
    }
    if (build.builtVersion === project.currentVersion) return
    await buildStoredProject(projectId, build.userId, project, build.platform)
  } catch (e) {
    console.error("background device build failed to start", projectId, e)
  }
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

export async function getPublicDeviceManifest(projectId: string, platform: DeviceManifestPlatform) {
  const [project] = await db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) return null

  const [build] = await db.select().from(deviceBuilds).where(eq(deviceBuilds.projectId, projectId)).limit(1)
  // A build only holds the platform it was made for; the phone's other one has nothing to serve.
  if (!build || build.status !== "ready" || !build.s3Prefix || build.platform !== platform) return null

  return await buildDeviceManifest({
    s3Prefix: build.s3Prefix,
    platform,
    projectId: project.id,
    projectName: project.name,
  })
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
