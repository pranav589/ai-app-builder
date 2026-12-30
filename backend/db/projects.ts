import { randomBytes } from "node:crypto";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db, messages, projects, type Project } from "@/db";

const hex = (bytes: number) => randomBytes(bytes).toString("hex");

export type ProjectSummary = {
  id: string;
  name: string;
  prompt: string | null;
  status: string | null;
  createdAt: Date;
  /** Moves with every change to the app, so a preview fetched for one value stays right until it changes. */
  updatedAt: Date;
  assetCount: number;
  themeColor: string | null;
  isPublic: boolean;
  publicSlug: string | null;
};

// Without previewScreens: it is ~140 KB a project, so lists must not carry it.
const summaryColumns = {
  id: projects.id,
  name: projects.name,
  prompt: projects.prompt,
  status: projects.status,
  assets: projects.assets,
  createdAt: projects.createdAt,
  updatedAt: projects.updatedAt,
  themeColor: projects.themeColor,
  isPublic: projects.isPublic,
  publicSlug: projects.publicSlug,
};

const toSummary = ({ assets, ...row }: Omit<ProjectSummary, "assetCount"> & Pick<Project, "assets">): ProjectSummary => ({
  ...row,
  assetCount: assets?.length ?? 0,
});

/**
 * Returns the most recent 60 projects owned by a user with asset counts.
 */
export async function listProjectsForUser(userId: string): Promise<ProjectSummary[]> {
  const rows = await db
    .select(summaryColumns)
    .from(projects)
    .where(eq(projects.userId, userId))
    .orderBy(desc(projects.createdAt))
    .limit(60);
  return rows.map(toSummary);
}

/**
 * Renames a project owned by the given user.
 */
export async function renameProject(projectId: string, userId: string, name: string): Promise<boolean> {
  const result = await db
    .update(projects)
    .set({ name, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning({ id: projects.id });
  return result.length > 0;
}

/** Sets (or, with null, clears) the project's design.md. */
export async function setProjectDesignDoc(projectId: string, userId: string, designDoc: string | null): Promise<boolean> {
  const result = await db
    .update(projects)
    .set({ designDoc, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning({ id: projects.id });
  return result.length > 0;
}

/**
 * Deletes a project owned by the given user. Related rows (messages, snapshots,
 * builds, backend, github link, web deployments...) cascade via FK constraints.
 * Returns the deleted project's asset keys so the caller can clean up storage.
 */
export async function deleteProjectForUser(projectId: string, userId: string): Promise<{ assetKeys: string[] } | null> {
  const [deleted] = await db
    .delete(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .returning({ assets: projects.assets });
  if (!deleted) return null;
  return { assetKeys: (deleted.assets ?? []).map((a) => a.key) };
}

/**
 * Clones a project (screens, assets list, engine...) into a new row owned by the
 * same user. The copy always starts private, with its own id and no public slug.
 */
export async function duplicateProject(
  projectId: string,
  userId: string,
  /** The app as the copy should have it. */
  appFor: (previewScreens: unknown, newId: string) => unknown
): Promise<ProjectSummary | null> {
  const [source] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!source) return null;

  const newId = `proj-${Date.now()}-${hex(3)}`;
  const [copy] = await db
    .insert(projects)
    .values({
      id: newId,
      userId,
      name: `${source.name} (copy)`,
      tagline: source.tagline,
      description: source.description,
      category: source.category,
      platform: source.platform,
      screensCount: source.screensCount,
      status: source.status,
      themeColor: source.themeColor,
      gradient: source.gradient,
      previewScreens: appFor(source.previewScreens, newId),
      prompt: source.prompt,
      assets: source.assets,
      engine: source.engine,
      currentVersion: source.currentVersion,
      designDoc: source.designDoc,
      isPublic: false,
      publicSlug: null,
    })
    .returning(summaryColumns);

  return toSummary(copy);
}

/**
 * Turns public sharing on/off for a project. Generates a public slug the first
 * time a project is made public; the slug is kept (not rotated) once enabling again.
 */
export async function setProjectVisibility(
  projectId: string,
  userId: string,
  isPublic: boolean
): Promise<{ isPublic: boolean; publicSlug: string | null } | null> {
  const [project] = await db
    .select({ publicSlug: projects.publicSlug })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  if (!project) return null;

  const publicSlug = isPublic ? (project.publicSlug ?? `app-${hex(5)}`) : project.publicSlug;

  await db
    .update(projects)
    .set({ isPublic, publicSlug, updatedAt: new Date() })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));

  return { isPublic, publicSlug: publicSlug ?? null };
}

export type PublicProjectSummary = {
  id: string;
  name: string;
  tagline: string | null;
  themeColor: string | null;
  updatedAt: Date;
  publicSlug: string;
  /** An official starter (no owner), shown ahead of community apps. */
  isTemplate: boolean;
};

/**
 * Returns the most recently updated public projects for the signed-out gallery, without their (large) app docs.
 */
export async function listPublicProjects(limit = 24): Promise<PublicProjectSummary[]> {
  const rows = await db
    .select({
      id: projects.id,
      name: projects.name,
      tagline: projects.tagline,
      themeColor: projects.themeColor,
      updatedAt: projects.updatedAt,
      publicSlug: projects.publicSlug,
      isTemplate: isNull(projects.userId).mapWith(Boolean),
    })
    .from(projects)
    .where(eq(projects.isPublic, true))
    .orderBy(desc(isNull(projects.userId)), desc(projects.updatedAt))
    .limit(limit);

  return rows.filter((r): r is PublicProjectSummary & { publicSlug: string } => Boolean(r.publicSlug));
}

/** The official templates (public projects nobody owns), without their app docs. */
export async function listTemplates() {
  const rows = await db
    .select({ name: projects.name, tagline: projects.tagline, publicSlug: projects.publicSlug, updatedAt: projects.updatedAt })
    .from(projects)
    .where(and(eq(projects.isPublic, true), isNull(projects.userId)))
    .orderBy(projects.name);
  return rows.filter((r): r is typeof r & { publicSlug: string } => Boolean(r.publicSlug));
}

/** The app docs of the given projects, by project id. */
export async function getProjectDocs(ids: string[]): Promise<Map<string, unknown>> {
  if (!ids.length) return new Map();
  const rows = await db.select({ id: projects.id, doc: projects.previewScreens }).from(projects).where(inArray(projects.id, ids));
  return new Map(rows.map((r) => [r.id, r.doc]));
}

/**
 * Looks up a public project's preview data by its public slug. Returns null if
 * the project doesn't exist or isn't public (never leaks a toggled-off project).
 */
export async function getPublicProjectBySlug(slug: string) {
  const [project] = await db
    .select({
      id: projects.id,
      name: projects.name,
      tagline: projects.tagline,
      themeColor: projects.themeColor,
      isTemplate: isNull(projects.userId).mapWith(Boolean),
      previewScreens: projects.previewScreens,
    })
    .from(projects)
    .where(and(eq(projects.publicSlug, slug), eq(projects.isPublic, true)))
    .limit(1);
  return project ?? null;
}

/** Ownership + status only, for callers that don't need the (large) project doc. */
export async function getProjectStatusForUser(projectId: string, userId: string) {
  const [project] = await db
    .select({ id: projects.id, status: projects.status })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  return project ?? null;
}

/**
 * Looks up a project owned by a specific user by ID, with its (large) app doc.
 */
export async function getProjectForUser(projectId: string, userId: string) {
  const [project] = await db
    .select({
      id: projects.id,
      status: projects.status,
      previewScreens: projects.previewScreens,
    })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1);
  return project ?? null;
}

/**
 * Looks up the sender of the most recent message in a project.
 */
export async function getLastMessageSender(projectId: string): Promise<string | null> {
  const [last] = await db
    .select({ sender: messages.sender })
    .from(messages)
    .where(eq(messages.projectId, projectId))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return last?.sender ?? null;
}

/**
 * Inserts a new project and its initial message in a single transaction.
 */
export async function createProjectRecord(
  projectData: typeof projects.$inferInsert,
  messageData: typeof messages.$inferInsert
): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(projects).values(projectData);
    await tx.insert(messages).values(messageData);
  });
}

/**
 * Updates the active theme on an existing project document without overwriting screens.
 */
export async function updateProjectTheme(
  projectId: string,
  userId: string,
  themeId: string,
  primaryColor: string
): Promise<void> {
  await db
    .update(projects)
    .set({
      previewScreens: sql`jsonb_set(${projects.previewScreens}, '{themes,activeId}', ${JSON.stringify(themeId)}::jsonb)`,
      themeColor: primaryColor,
      updatedAt: new Date(),
    })
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)));
}
