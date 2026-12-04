import { and, eq, ne, or } from "drizzle-orm"
import { builds, db, projectAppIdentities, users, type ProjectAppIdentityRow } from "@/db"
import { isPlaceholderBundleId, validateBundleId } from "@app/shared/app-project/store-readiness"
import { getConnection } from "./expo-connect"

export class AppIdentityError extends Error {
  constructor(message: string, public status: number) {
    super(message)
  }
}

/** A bundle-ID part: lowercase letters and digits, never starting with a digit. */
const idPart = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^[0-9]+/, "")

export function defaultBundleId(owner: string, appSlug: string): string {
  return `com.${idPart(owner) || "tendril"}.${idPart(appSlug) || "app"}`
}

async function takenByAnother(id: string, projectId: string): Promise<boolean> {
  const [row] = await db
    .select({ projectId: projectAppIdentities.projectId })
    .from(projectAppIdentities)
    .where(and(ne(projectAppIdentities.projectId, projectId), or(eq(projectAppIdentities.iosBundleId, id), eq(projectAppIdentities.androidPackage, id))))
    .limit(1)
  return Boolean(row)
}

/** `base`, or `base2`, `base3`... whichever no other project uses. */
async function uniqueBundleId(base: string, projectId: string): Promise<string> {
  for (let n = 1; n <= 20; n++) {
    const id = n === 1 ? base : `${base}${n}`
    if (!(await takenByAnother(id, projectId))) return id
  }
  return `${base}${idPart(projectId).slice(-8)}`
}

/** Whose name goes in a new bundle ID: the Expo account the app is built under, else the start of the user's email. */
async function ownerName(userId: string): Promise<string> {
  const expo = await getConnection(userId).catch(() => null)
  if (expo?.expoUsername) return expo.expoUsername
  const [user] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId)).limit(1)
  return user?.email.split("@")[0] ?? ""
}

function idFromAppJson(appJsonText: string | undefined): { id: string | null; slug: string } {
  try {
    const expo = (JSON.parse(appJsonText ?? "") as { expo?: { slug?: string; ios?: { bundleIdentifier?: string } } }).expo
    const id = expo?.ios?.bundleIdentifier ?? null
    return { id: id && !isPlaceholderBundleId(id) && !validateBundleId(id) ? id : null, slug: expo?.slug ?? "" }
  } catch {
    return { id: null, slug: "" }
  }
}

/**
 * The project's bundle ID / Android package, created on first use: an ID the app's own app.json names (not the old
 * `com.anything.*` placeholder), else com.<owner>.<app>, made unique across projects. One ID serves both platforms.
 */
export async function ensureAppIdentity(projectId: string, userId: string, appJsonText?: string): Promise<ProjectAppIdentityRow> {
  const [existing] = await db.select().from(projectAppIdentities).where(eq(projectAppIdentities.projectId, projectId)).limit(1)
  if (existing) return existing

  const fromApp = idFromAppJson(appJsonText)
  const id = fromApp.id ?? (await uniqueBundleId(defaultBundleId(await ownerName(userId), fromApp.slug), projectId))
  const [created] = await db
    .insert(projectAppIdentities)
    .values({ projectId, androidPackage: id, iosBundleId: id })
    .onConflictDoUpdate({ target: projectAppIdentities.projectId, set: { updatedAt: new Date() } })
    .returning()
  return created
}

/** The stores tie an app to its bundle ID for good, so it can't change once a native build has succeeded. */
export async function isIdentityLocked(projectId: string): Promise<boolean> {
  const [row] = await db
    .select({ id: builds.id })
    .from(builds)
    .where(and(eq(builds.projectId, projectId), eq(builds.status, "ready")))
    .limit(1)
  return Boolean(row)
}

export async function setBundleId(projectId: string, userId: string, id: string, appJsonText?: string): Promise<ProjectAppIdentityRow> {
  const invalid = validateBundleId(id)
  if (invalid) throw new AppIdentityError(invalid, 400)
  const current = await ensureAppIdentity(projectId, userId, appJsonText)
  if (current.iosBundleId === id && current.androidPackage === id) return current
  if (await isIdentityLocked(projectId)) throw new AppIdentityError("The bundle ID can't change after a successful build: the stores tie the app to it.", 409)
  if (await takenByAnother(id, projectId)) throw new AppIdentityError("Another project already uses this bundle ID.", 409)
  const [updated] = await db
    .update(projectAppIdentities)
    .set({ iosBundleId: id, androidPackage: id, updatedAt: new Date() })
    .where(eq(projectAppIdentities.projectId, projectId))
    .returning()
  return updated
}

export async function updateEasProject(
  projectId: string,
  opts: { easProjectId?: string | null; expoOwner?: string | null }
): Promise<void> {
  const updateData: Partial<typeof projectAppIdentities.$inferInsert> = {
    updatedAt: new Date(),
  }
  if (opts.easProjectId) updateData.easProjectId = opts.easProjectId
  if (opts.expoOwner) updateData.expoOwner = opts.expoOwner

  await db
    .update(projectAppIdentities)
    .set(updateData)
    .where(eq(projectAppIdentities.projectId, projectId))
}
