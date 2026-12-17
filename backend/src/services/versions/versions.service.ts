import { syncBackendSchema } from "../app-backend/backend.service";
import { and, eq } from "drizzle-orm";
import { db, messages, projects } from "@/db";
import { parseChangeSummary } from "@app/shared/agent/change-summary";
import { readAppDoc } from "@app/shared/app-runtime/app-doc";
import { getSnapshot, listSnapshots, restoreSnapshot } from "./store";
import { diffWorkspaces } from "./diff";
import { workspaceFromDoc } from "../verify/workspace";
import { activeRun } from "../agent/run-store";
import { refreshDeviceBuild } from "../device/device.service";

export class VersionNotFoundError extends Error {
  status = 404;
}

export class VersionConflictError extends Error {
  status = 409;
}

export async function listProjectVersions(userId: string, projectId: string) {
  const [project] = await db
    .select({ id: projects.id, currentVersion: projects.currentVersion })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!project) return null;

  const rows = await listSnapshots(projectId);

  return {
    current: project.currentVersion,
    versions: rows.map((r) => ({
      version: r.version,
      intent: r.intent,
      author: r.author,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}

export async function diffProjectVersion(
  userId: string,
  projectId: string,
  version: number,
) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);

  if (!project) return null;

  const snap = await getSnapshot(projectId, version);

  if (!snap) throw new VersionNotFoundError("That version doesn't exist.");

  const after = workspaceFromDoc(readAppDoc(snap.doc)).files;

  const before = snap.parentVersion
    ? workspaceFromDoc(
        readAppDoc((await getSnapshot(projectId, snap.parentVersion))?.doc),
      ).files
    : {};

  const files = diffWorkspaces(before, after);

  return {
    version,
    parentVersion: snap.parentVersion,
    intent: snap.intent,
    files,
  };
}

export async function restoreProjectVersion(
  userId: string,
  projectId: string,
  version: number,
) {
  const [project] = await db
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);

  if (!project) return null;

  if (await activeRun(projectId)) {
    throw new VersionConflictError(
      "The agent is working on this project right now. Wait for it to finish, then restore.",
    );
  }

  const result = await restoreSnapshot(projectId, version, { author: userId });

  if (!result) throw new VersionNotFoundError("That version doesn't exist.");

  // The restored version may have other collections or access rules than the database.
  await syncBackendSchema(projectId);
  refreshDeviceBuild(projectId);

  return { version: result.version };
}

/**
 * Takes back the edit a chat message reports: restores the version before it, but only while that edit is still the
 * project's current version (restoring an older one would also undo what came after) and only once.
 */
export async function undoChange(
  userId: string,
  projectId: string,
  messageId: string,
) {
  const [row] = await db
    .select({
      currentVersion: projects.currentVersion,
      pipelineData: messages.pipelineData,
    })
    .from(messages)
    .innerJoin(projects, eq(projects.id, messages.projectId))
    .where(
      and(
        eq(messages.id, messageId),
        eq(messages.projectId, projectId),
        eq(projects.userId, userId),
      ),
    )
    .limit(1);
  if (!row) return null;

  const data = (row.pipelineData ?? {}) as {
    version?: number;
    change?: unknown;
  };
  const change = parseChangeSummary(data.change);
  if (!change || change.undoTo === null)
    throw new VersionConflictError("This change can't be undone.");
  if (change.undone)
    throw new VersionConflictError("This change was already undone.");
  if (data.version !== row.currentVersion)
    throw new VersionConflictError(
      "The app has changed since, so this can't be undone on its own.",
    );
  if (await activeRun(projectId))
    throw new VersionConflictError(
      "The agent is working on this project right now. Wait for it to finish, then undo.",
    );

  const result = await restoreSnapshot(projectId, change.undoTo, {
    author: userId,
  });
  if (!result)
    throw new VersionNotFoundError(
      "The version before this change no longer exists.",
    );
  await db
    .update(messages)
    .set({ pipelineData: { ...data, change: { ...change, undone: true } } })
    .where(eq(messages.id, messageId));
  // An undone access rule must be undone in the database too.
  await syncBackendSchema(projectId);
  refreshDeviceBuild(projectId);
  return { version: result.version };
}
