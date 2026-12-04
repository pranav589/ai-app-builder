import type { BuildRow, WebDeployRunRow } from "@/db"
import { markBuilding, markFailed, markReady } from "./builds"
import { markWebBuilding, markWebDeploying, markWebFailed, markWebReady } from "./web-deploy"
import { updateEasProject } from "./app-identity"

// Applying a workflow's report, once it is trusted: the signed webhook (publish.service.ts) and the report sweeper
// (report-sweeper.ts, which reads the same report from the run's artifact with the creator's GitHub token) both end
// here. Each is safe to apply twice: a finished build or run is never reopened.

export type ReportPayload = Record<string, unknown>

export async function applyBuildReport(build: BuildRow, payload: ReportPayload) {
  if (build.status === "ready" || build.status === "failed") {
    return { ok: true, alreadyFinished: true }
  }

  // A mid-workflow ping: the EAS build has started.
  if (payload.stage === "building") {
    await markBuilding(build.id)
    return { ok: true, stage: "building" }
  }

  const status = typeof payload.status === "string" ? payload.status.toLowerCase() : ""
  const easBuildId = typeof payload.easBuildId === "string" ? payload.easBuildId : null
  const artifactUrl = typeof payload.artifactUrl === "string" ? payload.artifactUrl : null
  const workflowRunUrl = typeof payload.workflowRunUrl === "string" ? payload.workflowRunUrl : null
  const error = typeof payload.error === "string" ? payload.error : null
  const needsIosCredentials =
    Boolean(payload.needsIosCredentials) || Boolean(payload.iosCredentialsMissing) ? 1 : 0

  const easProjectId = typeof payload.easProjectId === "string" ? payload.easProjectId : null
  const expoOwner = typeof payload.expoOwner === "string" ? payload.expoOwner : null

  if (easProjectId || expoOwner) {
    await updateEasProject(build.projectId, { easProjectId, expoOwner }).catch(() => {})
  }

  if (status === "ready" && artifactUrl) {
    await markReady(build.id, {
      artifactUrl,
      easBuildId,
      workflowRunUrl,
    })
    return { ok: true, status: "ready" }
  } else {
    await markFailed(build.id, {
      error: error || (status === "ready" && !artifactUrl ? "Artifact URL missing from completed build" : "Build failed"),
      easBuildId,
      needsIosCredentials,
      workflowRunUrl,
    })
    return { ok: true, status: "failed" }
  }
}

export async function applyWebReport(run: WebDeployRunRow, payload: ReportPayload) {
  const runId = run.id
  const projectId = run.projectId

  const easProjectId = typeof payload.easProjectId === "string" ? payload.easProjectId : null
  const expoOwner = typeof payload.expoOwner === "string" ? payload.expoOwner : null
  if (easProjectId || expoOwner) {
    await updateEasProject(projectId, { easProjectId, expoOwner }).catch(() => {})
  }

  const stage = typeof payload.stage === "string" ? payload.stage.toLowerCase() : ""
  if (stage === "building") {
    await markWebBuilding(projectId, runId)
    return { ok: true, stage: "building" }
  }
  if (stage === "deploying") {
    await markWebDeploying(projectId, runId)
    return { ok: true, stage: "deploying" }
  }

  const status = typeof payload.status === "string" ? payload.status.toLowerCase() : ""
  const url = typeof payload.url === "string" ? payload.url : null
  const error = typeof payload.error === "string" ? payload.error : null
  const workflowRunUrl = typeof payload.workflowRunUrl === "string" ? payload.workflowRunUrl : null

  if (status === "ready" && url) {
    await markWebReady(projectId, runId, { url, workflowRunUrl })
    return { ok: true, status: "ready", url }
  } else {
    await markWebFailed(
      projectId,
      runId,
      error || (status === "ready" && !url ? "Deployment completed but no live URL was returned" : "Web deployment failed"),
      { workflowRunUrl }
    )
    return { ok: true, status: "failed" }
  }
}
