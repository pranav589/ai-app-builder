import JSZip from "jszip"
import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm"
import { builds, db, otaUpdates, projectGithubLinks, storeSubmissions, webDeployRuns } from "@/db"
import { downloadArtifactZip, getWorkflowRun, GithubApiError, listRunArtifacts } from "../github/api"
import { getAccess as getGithubAccess } from "../github/connect"
import { markFailed } from "./builds"
import { markWebFailed } from "./web-deploy"
import { applyUpdateReport } from "./ota.service"
import { markUpdateFailed } from "./ota-updates"
import { applySubmitReport } from "./submit.service"
import { finishSubmission } from "./store-submissions"
import { applyBuildReport, applyWebReport, type ReportPayload } from "./reports"
import { reportError } from "../ops/monitoring"

// Every publish workflow posts its result to Tendril, and also keeps it as a `tendril-report` run artifact. When the
// post never arrived (an unreachable webhook URL, the backend restarting) this sweep finds the item still in
// progress, waits for its GitHub run to finish, and applies the artifact's report exactly as the webhook would.

const SWEEP_EVERY_MS = 2 * 60 * 1000
/** Younger than this, the webhook is still the expected path; leave it alone. */
const MIN_AGE = sql`now() - interval '3 minutes'`
/** Dispatched but never matched to a GitHub run (correlation is best-effort): give up after this. */
const LOST_AFTER = sql`now() - interval '2 hours'`
const ARTIFACT = "tendril-report"

type Pending = {
  label: string
  userId: string
  owner: string
  repo: string
  runId: string
  apply: (report: ReportPayload) => Promise<unknown>
  fail: (error: string, workflowRunUrl: string | null) => Promise<unknown>
}

/** The report the workflow saved, or null when the run has none (it stopped before the report step). */
export async function readRunReport(token: string, owner: string, repo: string, runId: string): Promise<ReportPayload | null> {
  const artifact = (await listRunArtifacts(token, owner, repo, runId)).find((a) => a.name === ARTIFACT && !a.expired)
  if (!artifact) return null
  const zip = await JSZip.loadAsync(await downloadArtifactZip(token, owner, repo, artifact.id))
  const text = await zip.file("tendril-report.json")?.async("string")
  return text ? (JSON.parse(text) as ReportPayload) : null
}

/** Settles one item if its GitHub run has finished. Returns what happened, for logs and tests. */
export async function settle(p: Pending): Promise<"waiting" | "applied" | "failed" | "no-access"> {
  const access = await getGithubAccess(p.userId)
  if (!access) return "no-access"
  let run
  try {
    run = await getWorkflowRun(access.token, p.owner, p.repo, p.runId)
  } catch (e) {
    if (e instanceof GithubApiError && e.status === 404) {
      await p.fail("Its GitHub Actions run no longer exists, so its result is unknown. Start it again.", null)
      return "failed"
    }
    throw e
  }
  if (run.status !== "completed") return "waiting"
  const report = await readRunReport(access.token, p.owner, p.repo, p.runId)
  if (report) {
    await p.apply(report)
    return "applied"
  }
  await p.fail(`The GitHub Actions run ended (${run.conclusion ?? "unknown"}) without reporting a result. Check its log.`, run.html_url)
  return "failed"
}

async function pendingItems(): Promise<Pending[]> {
  const [buildRows, webRows, updateRows, submitRows] = await Promise.all([
    db
      .select()
      .from(builds)
      .where(and(inArray(builds.status, ["dispatching", "building"]), isNotNull(builds.workflowRunId), lt(builds.dispatchedAt, MIN_AGE))),
    db
      .select()
      .from(webDeployRuns)
      .where(and(inArray(webDeployRuns.status, ["dispatching", "building", "deploying"]), isNotNull(webDeployRuns.workflowRunId), lt(webDeployRuns.dispatchedAt, MIN_AGE))),
    db
      .select({ update: otaUpdates, owner: projectGithubLinks.repoOwner, repo: projectGithubLinks.repoName })
      .from(otaUpdates)
      .innerJoin(projectGithubLinks, and(eq(projectGithubLinks.projectId, otaUpdates.projectId), eq(projectGithubLinks.userId, otaUpdates.userId)))
      .where(and(eq(otaUpdates.status, "publishing"), isNotNull(otaUpdates.workflowRunId), lt(otaUpdates.dispatchedAt, MIN_AGE))),
    db
      .select({ submission: storeSubmissions, owner: projectGithubLinks.repoOwner, repo: projectGithubLinks.repoName })
      .from(storeSubmissions)
      .innerJoin(projectGithubLinks, and(eq(projectGithubLinks.projectId, storeSubmissions.projectId), eq(projectGithubLinks.userId, storeSubmissions.userId)))
      .where(and(eq(storeSubmissions.status, "submitting"), isNotNull(storeSubmissions.workflowRunId), lt(storeSubmissions.dispatchedAt, MIN_AGE))),
  ])

  return [
    ...buildRows.flatMap((b): Pending[] =>
      b.repoOwner && b.repoName && b.workflowRunId
        ? [{ label: `build ${b.id}`, userId: b.userId, owner: b.repoOwner, repo: b.repoName, runId: b.workflowRunId, apply: (r) => applyBuildReport(b, r), fail: (error, workflowRunUrl) => markFailed(b.id, { error, workflowRunUrl }) }]
        : []
    ),
    ...webRows.flatMap((w): Pending[] =>
      w.repoOwner && w.repoName && w.workflowRunId
        ? [{ label: `web run ${w.id}`, userId: w.userId, owner: w.repoOwner, repo: w.repoName, runId: w.workflowRunId, apply: (r) => applyWebReport(w, r), fail: (error, workflowRunUrl) => markWebFailed(w.projectId, w.id, error, { workflowRunUrl }) }]
        : []
    ),
    ...updateRows.map(({ update: u, owner, repo }): Pending => ({
      label: `update ${u.id}`,
      userId: u.userId,
      owner,
      repo,
      runId: u.workflowRunId!,
      apply: (r) => applyUpdateReport(u, r),
      fail: (error, workflowRunUrl) => markUpdateFailed(u.id, { error, workflowRunUrl }),
    })),
    ...submitRows.map(({ submission: s, owner, repo }): Pending => ({
      label: `submission ${s.id}`,
      userId: s.userId,
      owner,
      repo,
      runId: s.workflowRunId!,
      apply: (r) => applySubmitReport(s, r),
      fail: (error, workflowRunUrl) => finishSubmission(s.id, { status: "failed", error, workflowRunUrl }),
    })),
  ]
}

const LOST = "Tendril lost track of its GitHub Actions run, so its result is unknown. Start it again."

/** Items dispatched long ago that were never matched to a run can't be swept; end them so they don't block new ones. */
async function failLostItems() {
  const lost = or(isNull(builds.dispatchedAt), lt(builds.dispatchedAt, LOST_AFTER))
  const lostBuilds = await db
    .select({ id: builds.id })
    .from(builds)
    .where(and(inArray(builds.status, ["dispatching", "building"]), isNull(builds.workflowRunId), lost, lt(builds.createdAt, LOST_AFTER)))
  for (const b of lostBuilds) await markFailed(b.id, { error: LOST })
  const lostUpdates = await db
    .select({ id: otaUpdates.id })
    .from(otaUpdates)
    .where(and(inArray(otaUpdates.status, ["dispatching", "publishing"]), isNull(otaUpdates.workflowRunId), lt(otaUpdates.createdAt, LOST_AFTER)))
  for (const u of lostUpdates) await markUpdateFailed(u.id, { error: LOST })
  const lostSubmissions = await db
    .select({ id: storeSubmissions.id })
    .from(storeSubmissions)
    .where(and(inArray(storeSubmissions.status, ["dispatching", "submitting"]), isNull(storeSubmissions.workflowRunId), lt(storeSubmissions.createdAt, LOST_AFTER)))
  for (const s of lostSubmissions) await finishSubmission(s.id, { status: "failed", error: LOST })
}

let sweeping = false

export async function sweepReports(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    await failLostItems()
    for (const item of await pendingItems()) {
      try {
        const outcome = await settle(item)
        if (outcome === "applied" || outcome === "failed") console.log(`report sweeper: ${item.label} ${outcome}`)
      } catch (e) {
        console.error(`report sweeper: checking ${item.label} failed`, e)
        reportError(e)
      }
    }
  } finally {
    sweeping = false
  }
}

/** Started once the server listens (not in tests). */
export function startReportSweeper() {
  const timer = setInterval(() => void sweepReports().catch((e) => (console.error("report sweeper failed", e), reportError(e))), SWEEP_EVERY_MS)
  timer.unref()
}
