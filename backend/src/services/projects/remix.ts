import { randomBytes } from "node:crypto"
import { and, eq } from "drizzle-orm"
import { db, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { commitSnapshot } from "../versions/store"
import { withoutBackend } from "../app-backend/detach"

/**
 * Copies a public project's app (screens, data model, themes, code) into a new
 * private project owned by `userId`. The source's prompt, uploaded assets,
 * chat history and live data are never copied: sharing exposes the app, not
 * how it was made or what is in it. Returns null when the slug isn't public
 * or the app hasn't been built yet.
 */
export async function remixPublicProject(slug: string, userId: string): Promise<{ projectId: string } | null> {
  const [source] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.publicSlug, slug), eq(projects.isPublic, true)))
    .limit(1)
  if (!source) return null

  if (readAppDoc(source.previewScreens).screens.length === 0) return null

  const projectId = `proj-${Date.now()}-${randomBytes(3).toString("hex")}`
  const doc = readAppDoc(withoutBackend(source.previewScreens, projectId))
  // The doc goes in through commitSnapshot (not this insert) so the remix starts
  // with a real version 1 instead of a head with no history behind it.
  await db.insert(projects).values({
    id: projectId,
    userId,
    name: `${source.name} (remix)`,
    tagline: source.tagline,
    description: source.description,
    category: source.category,
    platform: source.platform,
    screensCount: source.screensCount,
    status: "ready",
    themeColor: source.themeColor,
    gradient: source.gradient,
    prompt: `Remix of ${source.name}`,
    engine: source.engine,
    designDoc: source.designDoc,
  })

  try {
    await commitSnapshot(projectId, doc, { author: userId, intent: `Remixed from ${source.name}` })
  } catch (err) {
    await db.delete(projects).where(eq(projects.id, projectId)).catch(() => undefined)
    throw err
  }
  return { projectId }
}
