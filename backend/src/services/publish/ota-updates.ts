import { and, desc, eq, inArray, isNotNull } from "drizzle-orm"
import { builds, db, otaUpdates, type BuildRow, type OtaUpdateRow, type OtaUpdateStatus } from "@/db"

const ACTIVE: OtaUpdateStatus[] = ["queued", "dispatching", "publishing"]

export async function getUpdate(id: string): Promise<OtaUpdateRow | null> {
  const [row] = await db.select().from(otaUpdates).where(eq(otaUpdates.id, id)).limit(1)
  return row ?? null
}

export async function listUpdatesForProject(projectId: string, limit = 20): Promise<OtaUpdateRow[]> {
  return db.select().from(otaUpdates).where(eq(otaUpdates.projectId, projectId)).orderBy(desc(otaUpdates.createdAt)).limit(limit)
}

export async function activeUpdate(projectId: string): Promise<OtaUpdateRow | null> {
  const [row] = await db
    .select()
    .from(otaUpdates)
    .where(and(eq(otaUpdates.projectId, projectId), inArray(otaUpdates.status, ACTIVE)))
    .limit(1)
  return row ?? null
}

/** The newest successful build that can take updates (built since updates were turned on, so it has a native hash). */
export async function latestUpdatableBuild(projectId: string): Promise<BuildRow | null> {
  const [row] = await db
    .select()
    .from(builds)
    .where(and(eq(builds.projectId, projectId), eq(builds.status, "ready"), isNotNull(builds.nativeHash)))
    .orderBy(desc(builds.finishedAt))
    .limit(1)
  return row ?? null
}

export async function createQueuedUpdate(values: { id: string; projectId: string; userId: string; message: string; nativeHash: string }): Promise<OtaUpdateRow> {
  const [row] = await db.insert(otaUpdates).values(values).returning()
  return row
}

export async function markUpdateDispatched(id: string, info: { workflowRunId?: string | null; workflowRunUrl?: string | null }) {
  await db
    .update(otaUpdates)
    .set({ status: "publishing", dispatchedAt: new Date(), ...info })
    .where(and(eq(otaUpdates.id, id), inArray(otaUpdates.status, ACTIVE)))
}

export async function markUpdateReady(id: string, info: { groupId: string | null; workflowRunUrl: string | null }) {
  await db
    .update(otaUpdates)
    .set({ status: "ready", finishedAt: new Date(), groupId: info.groupId, ...(info.workflowRunUrl ? { workflowRunUrl: info.workflowRunUrl } : {}) })
    .where(and(eq(otaUpdates.id, id), inArray(otaUpdates.status, ACTIVE)))
}

export async function markUpdateFailed(id: string, info: { error: string; workflowRunUrl?: string | null }) {
  await db
    .update(otaUpdates)
    .set({ status: "failed", finishedAt: new Date(), error: info.error.slice(0, 2000), ...(info.workflowRunUrl ? { workflowRunUrl: info.workflowRunUrl } : {}) })
    .where(and(eq(otaUpdates.id, id), inArray(otaUpdates.status, ACTIVE)))
}
