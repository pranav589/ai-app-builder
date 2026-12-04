import { and, eq } from "drizzle-orm"
import { db, projectGithubLinks, projects, webDeployRuns, type BuildFormat, type BuildPlatform } from "@/db"
import { getAccess as getGithubAccess } from "../github/connect"
import { cancelWorkflowRun } from "../github/api"
import { cancelActiveBuild, createQueuedBuild, getActiveBuildForTarget, getBuild, listBuildsForProject } from "./builds"
import {
  ExpoConnectError,
  forgetConnection,
  getAccess as getExpoAccess,
  getConnection as getExpoConnection,
  markRevoked as markExpoRevoked,
  saveToken,
} from "./expo-connect"
import { publishBuild } from "./run-publish"
import { applyBuildReport, applyWebReport } from "./reports"
import { requirePublishContext, requireWorkflowScope, runPublishAndMapErrors } from "./publish-context"
import { assertProjectBuilt } from "../app-project/zip-export"
import { runWebDeploy } from "./run-web-deploy"
import { cancelWebDeployment, claimWebDeployment, getWebDeployment, listWebDeployRuns } from "./web-deploy"
import { verifyPublishWebhookSignature } from "./webhook-auth"

const SEMVER_REGEX = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/

export async function saveExpoUserToken(userId: string, token: string) {
  return await saveToken(userId, token)
}

export async function getExpoUserStatus(userId?: string) {
  if (!userId) return { connected: false }
  const conn = await getExpoConnection(userId)
  return { connected: Boolean(conn), username: conn?.expoUsername || null }
}

export async function forgetExpoUserConnection(userId: string) {
  await forgetConnection(userId)
  return { ok: true }
}

export async function startProjectBuild(userId: string, projectId: string, body: any) {
  const platform = body?.platform as BuildPlatform
  if (platform !== "android" && platform !== "ios") {
    throw Object.assign(new Error("Platform must be 'android' or 'ios'."), { status: 400, code: "invalid_platform" })
  }

  const format = body?.format as BuildFormat
  if (platform === "android" && format !== "aab" && format !== "apk") {
    throw Object.assign(new Error("Android format must be 'aab' or 'apk'."), { status: 400, code: "invalid_format" })
  }
  if (platform === "ios" && format !== "ipa") {
    throw Object.assign(new Error("iOS format must be 'ipa'."), { status: 400, code: "invalid_format" })
  }

  const version = typeof body?.version === "string" ? body.version.trim() : ""
  if (!version || !SEMVER_REGEX.test(version)) {
    throw Object.assign(new Error("Version must be a valid semver string (e.g. 1.0.0)."), { status: 400, code: "invalid_version" })
  }

  const { project, linked, githubAccess, expoAccess } = await requirePublishContext(userId, projectId)

  const active = await getActiveBuildForTarget(projectId, platform, format)
  if (active) {
    throw Object.assign(new Error(`A ${platform.toUpperCase()} ${format.toUpperCase()} build is already in progress.`), { status: 409, code: "build_in_progress", buildId: active.id })
  }

  const buildId = crypto.randomUUID()
  const queuedBuild = await createQueuedBuild({
    id: buildId,
    projectId,
    userId,
    platform,
    format,
    version,
    repoOwner: linked.repoOwner,
    repoName: linked.repoName,
  })

  await runPublishAndMapErrors(userId, () =>
    publishBuild({
      projectId,
      userId,
      projectName: project.name,
      previewScreens: project.previewScreens,
      buildId: queuedBuild.id,
      platform,
      format,
      version,
      repoOwner: linked.repoOwner,
      repoName: linked.repoName,
      githubToken: githubAccess.token,
      expoToken: expoAccess.token,
    })
  )

  return { ok: true, buildId: queuedBuild.id }
}

export async function listBuilds(projectId: string) {
  const builds = await listBuildsForProject(projectId)
  return { builds }
}

export async function retryBuild(userId: string, projectId: string, buildId: string) {
  const failedBuild = await getBuild(buildId)
  if (!failedBuild || failedBuild.projectId !== projectId) {
    throw Object.assign(new Error("Build not found."), { status: 404, code: "not_found" })
  }
  if (failedBuild.status !== "failed") {
    throw Object.assign(new Error("Only failed builds can be retried."), { status: 409, code: "conflict" })
  }

  let repoOwner = failedBuild.repoOwner
  let repoName = failedBuild.repoName
  if (!repoOwner || !repoName) {
    const [linked] = await db
      .select()
      .from(projectGithubLinks)
      .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
      .limit(1)
    if (linked) {
      repoOwner = linked.repoOwner
      repoName = linked.repoName
    }
  }

  if (!repoOwner || !repoName) {
    throw Object.assign(new Error("Repository link missing."), { status: 409, code: "not_linked" })
  }

  const githubAccess = await getGithubAccess(userId)
  if (!githubAccess) {
    throw Object.assign(new Error("GitHub account not connected."), { status: 409, code: "github_not_connected" })
  }
  requireWorkflowScope(githubAccess.scope)
  const expoAccess = await getExpoAccess(userId)
  if (!expoAccess) {
    throw Object.assign(new Error("Expo account not connected."), { status: 409, code: "expo_not_connected" })
  }

  const [project] = await db
    .select({ name: projects.name, previewScreens: projects.previewScreens })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)

  if (!project) throw Object.assign(new Error("Project not found."), { status: 404 })
  assertProjectBuilt(project.previewScreens)

  const newBuildId = crypto.randomUUID()
  const queuedBuild = await createQueuedBuild({
    id: newBuildId,
    projectId,
    userId,
    platform: failedBuild.platform,
    format: failedBuild.format,
    version: failedBuild.version || "1.0.0",
    repoOwner,
    repoName,
  })

  await runPublishAndMapErrors(userId, () =>
    publishBuild({
      projectId,
      userId,
      projectName: project.name,
      previewScreens: project.previewScreens,
      buildId: queuedBuild.id,
      platform: failedBuild.platform,
      format: failedBuild.format,
      version: failedBuild.version || "1.0.0",
      repoOwner,
      repoName,
      githubToken: githubAccess.token,
      expoToken: expoAccess.token,
    })
  )

  return { ok: true, buildId: queuedBuild.id }
}

export async function getWebDeploymentStatus(projectId: string) {
  const deployment = await getWebDeployment(projectId)
  const runs = await listWebDeployRuns(projectId)
  return { deployment, runs }
}

export async function triggerWebDeployment(userId: string, projectId: string) {
  const { project, linked, githubAccess, expoAccess } = await requirePublishContext(userId, projectId)

  const claim = await claimWebDeployment({
    projectId,
    userId,
    repoOwner: linked.repoOwner,
    repoName: linked.repoName,
  })
  if (!claim.ok) {
    throw Object.assign(new Error("A web deployment is already in progress."), { status: 409, code: "deploy_in_progress" })
  }

  await runPublishAndMapErrors(userId, () =>
    runWebDeploy({
      projectId,
      runId: claim.runId,
      userId,
      projectName: project.name,
      previewScreens: project.previewScreens,
      expoToken: expoAccess.token,
      githubToken: githubAccess.token,
      repoOwner: linked.repoOwner,
      repoName: linked.repoName,
    })
  )

  return { ok: true, deployment: claim.deployment }
}

const INVALID_WEBHOOK_SIGNATURE = () => Object.assign(new Error("Invalid webhook signature"), { status: 401 })

function parseWebhookBody(rawBody: string): Record<string, unknown> {
  try {
    return JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 })
  }
}

export async function handlePublishWebhookEvent(rawBody: string, sigHeader: string | null) {
  if (!sigHeader) throw INVALID_WEBHOOK_SIGNATURE() // skip the lookup for unsigned requests
  const payload = parseWebhookBody(rawBody)

  const buildId = typeof payload.buildId === "string" ? payload.buildId : ""
  if (!buildId) throw Object.assign(new Error("Missing buildId"), { status: 400 })

  // The signature key is bound to the build's own project, never to ids the sender supplies. An
  // unknown build answers like a bad signature so ids cannot be probed without a valid key.
  const build = await getBuild(buildId)
  if (!build || !verifyPublishWebhookSignature(rawBody, sigHeader, build.projectId)) throw INVALID_WEBHOOK_SIGNATURE()

  return applyBuildReport(build, payload)
}

export async function handleWebWebhookEvent(rawBody: string, sigHeader: string | null) {
  if (!sigHeader) throw INVALID_WEBHOOK_SIGNATURE()
  const payload = parseWebhookBody(rawBody)

  const runId = typeof payload.runId === "string" ? payload.runId : ""
  if (!runId) throw Object.assign(new Error("Missing runId"), { status: 400 })

  const [run] = await db.select().from(webDeployRuns).where(eq(webDeployRuns.id, runId)).limit(1)
  if (!run || !verifyPublishWebhookSignature(rawBody, sigHeader, run.projectId)) throw INVALID_WEBHOOK_SIGNATURE()
  return applyWebReport(run, payload)
}


const STOPPED = "Stopped by you."

/**
 * Stop also cancels the GitHub Actions run, so it stops using the creator's Actions minutes. Best effort: our row is
 * already marked stopped, and a run that already ended (409) or can't be reached is left as is. An EAS build already
 * handed to Expo's servers keeps going there; cancelling that needs the creator's Expo dashboard.
 */
async function cancelGithubRun(userId: string, owner: string | null, repo: string | null, runId: string | null) {
  if (!owner || !repo || !runId) return
  try {
    const access = await getGithubAccess(userId)
    if (access) await cancelWorkflowRun(access.token, owner, repo, runId)
  } catch (e) {
    console.warn("cancelling the GitHub Actions run failed", runId, e instanceof Error ? e.message : e)
  }
}

export async function stopBuild(projectId: string, buildId: string) {
  const build = await getBuild(buildId)
  if (!build || build.projectId !== projectId) {
    throw Object.assign(new Error("Build not found."), { status: 404, code: "not_found" })
  }
  if (!(await cancelActiveBuild(buildId, STOPPED))) {
    throw Object.assign(new Error("This build is not running."), { status: 409, code: "not_running" })
  }
  await cancelGithubRun(build.userId, build.repoOwner, build.repoName, build.workflowRunId)
  return { ok: true }
}

export async function stopWebDeployment(projectId: string) {
  const run = await cancelWebDeployment(projectId, STOPPED)
  if (!run) {
    throw Object.assign(new Error("No web deployment is running."), { status: 409, code: "not_running" })
  }
  await cancelGithubRun(run.userId, run.repoOwner, run.repoName, run.workflowRunId)
  return { ok: true }
}
