import { randomBytes } from "node:crypto"
import { and, eq, isNull, lt, sql } from "drizzle-orm"
import { db, imageJobs } from "@/db"
import { getImageKitConfig, isImageKitConfigured } from "@/lib/imagekit"
import { isImageGenerationConfigured, SEED_PHOTO_TRANSFORM } from "@/lib/imagekit/generate"

export const GENERATED_FOLDER = "/appforge/generated"
export const MAX_JOBS_PER_BUILD = 40
export const MAX_ATTEMPTS = 3
/** A photo still not rendered this long after its build is given up on, so a provider that is down or out of quota can't leave jobs waiting for days. */
export const JOB_TIMEOUT_MIN = 30
/** A claimed job that isn't finished by then (the server died mid-job) becomes claimable again. */
const LEASE_S = 180

export type ClaimedJob = { id: string; projectId: string; description: string; category: string | null; attempts: number }

/** Generation needs both a renderer and somewhere to host the result; without them builds use the library only. */
export const imageQueueEnabled = () => isImageKitConfigured() && isImageGenerationConfigured()

export const newImageJobId = () => `gen_${Date.now().toString(36)}${randomBytes(5).toString("hex")}`
export const generatedFileName = (jobId: string) => `${jobId}.jpg`

/** The photo's final URL, known before the file exists: the worker uploads to exactly this path. */
export function generatedImageUrl(jobId: string): string {
  return `${getImageKitConfig().urlEndpoint}${GENERATED_FOLDER}/${generatedFileName(jobId)}?${SEED_PHOTO_TRANSFORM}`
}

export async function enqueueImageJobs(projectId: string, jobs: { id: string; description: string; category?: string }[]): Promise<void> {
  if (!jobs.length) return
  await db.insert(imageJobs).values(jobs.map((j) => ({ id: j.id, projectId, description: j.description, category: j.category ?? null })))
}

/** Takes up to `limit` due jobs for this worker. skip locked keeps two servers from taking the same one. */
export async function claimDueJobs(limit: number): Promise<ClaimedJob[]> {
  const rows = await db.execute<{ id: string; project_id: string; description: string; category: string | null; attempts: number }>(sql`
    update image_jobs set attempts = attempts + 1, next_attempt_at = now() + make_interval(secs => ${LEASE_S})
    where id in (
      select id from image_jobs where status = 'pending' and next_attempt_at <= now()
      order by next_attempt_at limit ${limit} for update skip locked
    )
    returning id, project_id, description, category, attempts`)
  return rows.map((r) => ({ id: r.id, projectId: r.project_id, description: r.description, category: r.category, attempts: r.attempts }))
}

/** Fails every pending job older than the timeout, whatever it is waiting for. Returns how many. */
export async function failTimedOutJobs(): Promise<number> {
  const rows = await db
    .update(imageJobs)
    .set({ status: "failed", error: `timed out after ${JOB_TIMEOUT_MIN} minutes` })
    .where(and(eq(imageJobs.status, "pending"), lt(imageJobs.createdAt, sql`now() - make_interval(mins => ${JOB_TIMEOUT_MIN})`)))
    .returning({ id: imageJobs.id })
  return rows.length
}

/** How many of a project's photos are still waiting to be rendered (claimed ones included). */
export async function pendingJobCount(projectId: string): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(imageJobs).where(and(eq(imageJobs.projectId, projectId), eq(imageJobs.status, "pending")))
  return row?.n ?? 0
}

/** A rendered photo: paid when the gateway made it (users are charged a credit for it), with what it cost us. */
export async function markDone(id: string, photo: { paid: boolean; costInr: number | null }): Promise<void> {
  await db.update(imageJobs).set({ status: "done", error: null, paid: photo.paid, costInr: photo.costInr }).where(eq(imageJobs.id, id))
}

/**
 * Projects with delivered paid photos not charged yet and none left to render: a build's photos are charged together
 * once they are all done, so the credit history shows one line per build, not forty.
 */
export async function projectsReadyToCharge(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ projectId: imageJobs.projectId })
    .from(imageJobs)
    .where(
      and(
        eq(imageJobs.status, "done"),
        eq(imageJobs.paid, true),
        isNull(imageJobs.chargedAt),
        sql`not exists (select 1 from ${imageJobs} p where p.project_id = ${imageJobs.projectId} and p.status = 'pending')`,
      ),
    )
  return rows.map((r) => r.projectId)
}

export async function markFailed(id: string, error: string): Promise<void> {
  await db.update(imageJobs).set({ status: "failed", error: error.slice(0, 500) }).where(eq(imageJobs.id, id))
}

/** Puts a job back to be tried at `at`. `refund` gives the attempt back (a daily limit isn't the job's fault). */
export async function retryAt(id: string, at: Date, error: string, refund = false): Promise<void> {
  await db
    .update(imageJobs)
    .set({ nextAttemptAt: at, error: error.slice(0, 500), ...(refund ? { attempts: sql`greatest(${imageJobs.attempts} - 1, 0)` } : {}) })
    .where(eq(imageJobs.id, id))
}
