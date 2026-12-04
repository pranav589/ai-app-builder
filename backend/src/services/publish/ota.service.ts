import { randomUUID } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { db, projectGithubLinks, type OtaUpdateRow } from "@/db"
import { dispatchProjectWorkflow } from "./dispatch"
import { buildUpdateReportScript, buildUpdateWorkflowYaml } from "./eas-update-config"
import { nativeExportFiles } from "./native-export"
import { publishWebhookUrl, requirePublishContext, runPublishAndMapErrors } from "./publish-context"
import {
  activeUpdate,
  createQueuedUpdate,
  getUpdate,
  latestUpdatableBuild,
  listUpdatesForProject,
  markUpdateDispatched,
  markUpdateFailed,
  markUpdateReady,
} from "./ota-updates"
import { verifyPublishWebhookSignature } from "./webhook-auth"

const MESSAGE_MAX = 200
const conflict = (message: string, code: string) => Object.assign(new Error(message), { status: 409, code })

/** The update history, and the build updates would go to (null when no installed build can take one yet). */
export async function listUpdates(projectId: string) {
  const [updates, build] = await Promise.all([listUpdatesForProject(projectId), latestUpdatableBuild(projectId)])
  return { updates, build: build ? { id: build.id, platform: build.platform, version: build.version, finishedAt: build.finishedAt } : null }
}

/**
 * Publishes the app's current code to its installed production builds. Refused when the change needs a new build
 * (its native make-up differs from the latest build's): Expo would hold such an update back anyway, silently.
 */
export async function publishUpdate(userId: string, projectId: string, body: { message?: unknown }) {
  const message = (typeof body?.message === "string" ? body.message.trim() : "") || "Update from Tendril"
  if (message.length > MESSAGE_MAX) throw Object.assign(new Error(`Keep the update message under ${MESSAGE_MAX} characters.`), { status: 400 })

  const { project, linked, githubAccess, expoAccess } = await requirePublishContext(userId, projectId)

  const build = await latestUpdatableBuild(projectId)
  if (!build?.nativeHash) {
    throw conflict("Build and install the app first: updates only reach builds made since updates were turned on.", "no_updatable_build")
  }
  if (await activeUpdate(projectId)) throw conflict("An update is already being published.", "update_in_progress")

  // The same version as the build, so the update matches what is installed.
  const { files, binaries, nativeHash } = await nativeExportFiles({ projectId, userId, projectName: project.name, previewScreens: project.previewScreens, version: build.version })
  if (nativeHash !== build.nativeHash) {
    throw conflict("This change needs a new build: it changes the app's native setup (a package, permission, icon or name). Build and publish again; updates work again after that.", "needs_new_build")
  }

  const update = await createQueuedUpdate({ id: randomUUID(), projectId, userId, message, nativeHash })
  files[".github/workflows/eas-update.yml"] = buildUpdateWorkflowYaml()
  files[".github/scripts/report-update.js"] = buildUpdateReportScript({ webhookUrl: publishWebhookUrl("update-webhook", process.env.PUBLISH_UPDATE_WEBHOOK_URL) })

  await runPublishAndMapErrors(userId, async () => {
    try {
      await dispatchProjectWorkflow({
        projectId,
        githubToken: githubAccess.token,
        expoToken: expoAccess.token,
        repoOwner: linked.repoOwner,
        repoName: linked.repoName,
        linked: await linkRow(projectId, userId),
        exportFiles: files,
        exportBinaries: binaries,
        commitMessage: `Publish update: ${message}`,
        workflowFileName: "eas-update.yml",
        workflowInputs: { update_id: update.id, message },
        onDispatched: (info) => markUpdateDispatched(update.id, info),
        onFailed: (error) => markUpdateFailed(update.id, { error }),
      })
    } catch (err) {
      await markUpdateFailed(update.id, { error: err instanceof Error ? err.message : String(err) })
      throw err
    }
  })
  return { ok: true, updateId: update.id }
}

async function linkRow(projectId: string, userId: string) {
  const [row] = await db
    .select()
    .from(projectGithubLinks)
    .where(and(eq(projectGithubLinks.projectId, projectId), eq(projectGithubLinks.userId, userId)))
    .limit(1)
  return row
}

const INVALID_SIGNATURE = () => Object.assign(new Error("Invalid webhook signature"), { status: 401 })

/** POST /api/publish/update-webhook: the update workflow's signed result. */
export async function handleUpdateWebhookEvent(rawBody: string, sigHeader: string | null) {
  if (!sigHeader) throw INVALID_SIGNATURE()
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    throw Object.assign(new Error("Invalid JSON body"), { status: 400 })
  }
  const updateId = typeof payload.updateId === "string" ? payload.updateId : ""
  if (!updateId) throw Object.assign(new Error("Missing updateId"), { status: 400 })

  // Keyed by the update's own project, never by anything the sender says; an unknown id answers like a bad signature.
  const update = await getUpdate(updateId)
  if (!update || !verifyPublishWebhookSignature(rawBody, sigHeader, update.projectId)) throw INVALID_SIGNATURE()
  return applyUpdateReport(update, payload)
}

/** Records an update's result; shared by the webhook and the report sweeper. A finished update is never reopened. */
export async function applyUpdateReport(update: OtaUpdateRow, payload: Record<string, unknown>) {
  const updateId = update.id
  if (update.status === "ready" || update.status === "failed") return { ok: true, alreadyFinished: true }

  const workflowRunUrl = typeof payload.workflowRunUrl === "string" ? payload.workflowRunUrl : null
  if (payload.status === "ready") {
    await markUpdateReady(updateId, { groupId: typeof payload.groupId === "string" ? payload.groupId : null, workflowRunUrl })
    return { ok: true, status: "ready" }
  }
  await markUpdateFailed(updateId, { error: typeof payload.error === "string" ? payload.error : "The update failed.", workflowRunUrl })
  return { ok: true, status: "failed" }
}
