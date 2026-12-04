import { and, desc, eq, inArray } from "drizzle-orm"
import { db, storeSubmissions, type StoreSubmissionRow, type StoreSubmissionStatus } from "@/db"

export const ACTIVE_SUBMISSION: StoreSubmissionStatus[] = ["queued", "dispatching", "submitting"]

export async function getSubmission(id: string): Promise<StoreSubmissionRow | null> {
  const [row] = await db.select().from(storeSubmissions).where(eq(storeSubmissions.id, id)).limit(1)
  return row ?? null
}

export async function listSubmissionsForProject(projectId: string, limit = 30): Promise<StoreSubmissionRow[]> {
  return db.select().from(storeSubmissions).where(eq(storeSubmissions.projectId, projectId)).orderBy(desc(storeSubmissions.createdAt)).limit(limit)
}

export async function activeSubmissionForBuild(buildId: string): Promise<StoreSubmissionRow | null> {
  const [row] = await db
    .select()
    .from(storeSubmissions)
    .where(and(eq(storeSubmissions.buildId, buildId), inArray(storeSubmissions.status, ACTIVE_SUBMISSION)))
    .limit(1)
  return row ?? null
}

export async function createQueuedSubmission(values: {
  id: string
  projectId: string
  userId: string
  buildId: string
  platform: StoreSubmissionRow["platform"]
  track: string | null
}): Promise<StoreSubmissionRow> {
  const [row] = await db.insert(storeSubmissions).values(values).returning()
  return row
}

export async function markSubmissionDispatched(id: string, info: { workflowRunId?: string | null; workflowRunUrl?: string | null }) {
  await db
    .update(storeSubmissions)
    .set({ status: "submitting", dispatchedAt: new Date(), ...info })
    .where(and(eq(storeSubmissions.id, id), inArray(storeSubmissions.status, ACTIVE_SUBMISSION)))
}

/** Ends an in-flight submission; a finished one is never reopened. */
export async function finishSubmission(id: string, result: { status: "submitted" | "failed"; error?: string | null; workflowRunUrl?: string | null }) {
  await db
    .update(storeSubmissions)
    .set({
      status: result.status,
      finishedAt: new Date(),
      error: result.error ? result.error.slice(0, 2000) : null,
      ...(result.workflowRunUrl ? { workflowRunUrl: result.workflowRunUrl } : {}),
    })
    .where(and(eq(storeSubmissions.id, id), inArray(storeSubmissions.status, ACTIVE_SUBMISSION)))
}
