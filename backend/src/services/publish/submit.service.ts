import { randomUUID } from "node:crypto"
import type { StoreSubmissionRow } from "@/db"
import type { StoreSubmissionRow as StoreSubmissionView, SubmitBuildRequest } from "@app/shared/api-types"
import { isAscAppId, isPlayTrack, submitBlockers } from "@app/shared/app-project/store-readiness"
import { getStoreSecret } from "../store-credentials/store-credentials.service"
import { getStoreSettings, saveAscAppId } from "../store/store-settings.service"
import { getBuild } from "./builds"
import { dispatchProjectWorkflow } from "./dispatch"
import {
  ASC_KEY_SECRET,
  buildConfigureSubmitScript,
  buildSubmitReportScript,
  buildSubmitWorkflowYaml,
  PLAY_KEY_SECRET,
} from "./eas-submit-config"
import { upsertRepoSecret } from "./github-secrets"
import { nativeExportFiles } from "./native-export"
import { publishWebhookUrl, requirePublishContext, runPublishAndMapErrors } from "./publish-context"
import {
  activeSubmissionForBuild,
  createQueuedSubmission,
  finishSubmission,
  getSubmission,
  listSubmissionsForProject,
  markSubmissionDispatched,
} from "./store-submissions"
import { readSignedReport } from "./webhook-auth"

const refuse = (status: number, message: string, code: string) => Object.assign(new Error(message), { status, code })

const view = (s: StoreSubmissionRow): StoreSubmissionView => ({
  id: s.id,
  buildId: s.buildId,
  platform: s.platform,
  track: s.track,
  status: s.status,
  workflowRunUrl: s.workflowRunUrl,
  error: s.error,
  createdAt: s.createdAt.toISOString(),
  finishedAt: s.finishedAt?.toISOString() ?? null,
})

export async function listSubmissions(projectId: string) {
  return { submissions: (await listSubmissionsForProject(projectId)).map(view) }
}

/**
 * Sends a finished store build to App Store Connect (TestFlight) or a Google Play track with `eas submit`, run by a
 * workflow in the creator's repo with the store key they saved in Tendril.
 */
export async function submitBuild(userId: string, projectId: string, buildId: string, body: Partial<SubmitBuildRequest>) {
  const build = await getBuild(buildId)
  if (!build || build.projectId !== projectId) throw refuse(404, "Build not found.", "build_not_found")
  if (build.status !== "ready" || !build.easBuildId) throw refuse(409, "Only a finished build can be sent to a store.", "build_not_ready")
  if (build.format === "apk") throw refuse(409, "Google Play takes app bundles: build an AAB to submit.", "apk_not_submittable")

  const credentialId = typeof body?.credentialId === "string" ? body.credentialId : ""
  if (!credentialId) throw refuse(400, "Choose the store key to submit with.", "credential_required")
  const secret = await getStoreSecret(userId, credentialId)
  const wanted = build.platform === "ios" ? "apple_asc_key" : "google_play_sa"
  if (secret.kind !== wanted) {
    throw refuse(400, build.platform === "ios" ? "iOS builds need an App Store Connect key." : "Android builds need a Google Play service account.", "wrong_credential")
  }

  const settings = await getStoreSettings(projectId, userId)
  const blockers = submitBlockers(settings.readiness)
  if (blockers.length) throw refuse(409, `Fix these first: ${blockers.map((b) => b.message).join(" ")}`, "not_ready")

  let track: string | null = null
  let ascAppId = ""
  if (build.platform === "android") {
    track = body?.track ?? "internal"
    if (!isPlayTrack(track)) throw refuse(400, "Choose a Google Play track.", "invalid_track")
  } else {
    ascAppId = (typeof body?.ascAppId === "string" ? body.ascAppId.trim() : "") || settings.ascAppId || ""
    if (!isAscAppId(ascAppId)) {
      throw refuse(400, "Enter the app's Apple ID from App Store Connect (App Information page): a number.", "asc_app_id_required")
    }
  }

  const { project, linked, githubAccess, expoAccess } = await requirePublishContext(userId, projectId)
  if (await activeSubmissionForBuild(buildId)) throw refuse(409, "This build is already being submitted.", "submission_in_progress")
  if (ascAppId && ascAppId !== settings.ascAppId) await saveAscAppId(projectId, ascAppId)

  const submission = await createQueuedSubmission({ id: randomUUID(), projectId, userId, buildId, platform: build.platform, track })
  const fail = (error: string) => finishSubmission(submission.id, { status: "failed", error })

  // The same files the build pushed (at its version), plus the submit workflow: pushing replaces the repo's tree.
  const { files, binaries } = await nativeExportFiles({ projectId, userId, projectName: project.name, previewScreens: project.previewScreens, version: build.version })
  files[".github/workflows/eas-submit.yml"] = buildSubmitWorkflowYaml()
  files[".github/scripts/configure-submit.js"] = buildConfigureSubmitScript()
  files[".github/scripts/report-submit.js"] = buildSubmitReportScript({ webhookUrl: publishWebhookUrl("submit-webhook", process.env.PUBLISH_SUBMIT_WEBHOOK_URL) })

  await runPublishAndMapErrors(userId, async () => {
    try {
      // Written fresh before every run, so a key replaced in Tendril is the one used.
      await upsertRepoSecret(
        githubAccess.token,
        linked.repoOwner,
        linked.repoName,
        secret.kind === "apple_asc_key" ? ASC_KEY_SECRET : PLAY_KEY_SECRET,
        secret.kind === "apple_asc_key" ? JSON.stringify(secret.key) : secret.json
      )
      await dispatchProjectWorkflow({
        projectId,
        githubToken: githubAccess.token,
        expoToken: expoAccess.token,
        repoOwner: linked.repoOwner,
        repoName: linked.repoName,
        linked,
        exportFiles: files,
        exportBinaries: binaries,
        commitMessage: `Submit ${build.platform === "ios" ? "iOS" : "Android"} build v${build.version} to the store`,
        workflowFileName: "eas-submit.yml",
        workflowInputs: { submission_id: submission.id, platform: build.platform, eas_build_id: build.easBuildId!, track: track ?? "", asc_app_id: ascAppId },
        onDispatched: (info) => markSubmissionDispatched(submission.id, info),
        onFailed: fail,
      })
    } catch (err) {
      await fail(err instanceof Error ? err.message : String(err))
      throw err
    }
  })
  return { ok: true, submissionId: submission.id }
}

/** POST /api/publish/submit-webhook: the submit workflow's signed result. */
export async function handleSubmitWebhookEvent(rawBody: string, sigHeader: string | null) {
  const { row, payload } = await readSignedReport(rawBody, sigHeader, "submissionId", getSubmission)
  return applySubmitReport(row, payload)
}

/** Records a submission's result; shared by the webhook and the report sweeper. */
export async function applySubmitReport(submission: StoreSubmissionRow, payload: Record<string, unknown>) {
  if (submission.status === "submitted" || submission.status === "failed") return { ok: true, alreadyFinished: true }
  const workflowRunUrl = typeof payload.workflowRunUrl === "string" ? payload.workflowRunUrl : null
  if (payload.status === "submitted") {
    await finishSubmission(submission.id, { status: "submitted", workflowRunUrl })
    return { ok: true, status: "submitted" }
  }
  await finishSubmission(submission.id, { status: "failed", error: typeof payload.error === "string" ? payload.error : "The submission failed.", workflowRunUrl })
  return { ok: true, status: "failed" }
}
