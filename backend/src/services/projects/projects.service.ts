import { and, eq } from "drizzle-orm"
import { db, projects } from "@/db"
import {
  createProjectRecord,
  deleteProjectForUser,
  duplicateProject as duplicateRow,
  getLastMessageSender,
  getProjectDocs,
  getProjectForUser,
  getProjectStatusForUser,
  getPublicProjectBySlug as publicRow,
  listProjectsForUser,
  listPublicProjects as publicRows,
  listTemplates,
  renameProject,
  setProjectDesignDoc,
  setProjectVisibility,
  updateProjectTheme,
  type ProjectSummary,
  type PublicProjectSummary,
} from "@/db/projects"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { withoutBackend } from "../app-backend/detach"
import { slug } from "@app/shared/app-project/scaffold"
import { buildExportFileMap, zipFileMap } from "../app-project/zip-export"

export {
  listProjectsForUser,
  renameProject,
  deleteProjectForUser,
  setProjectDesignDoc,
  setProjectVisibility,
  getProjectForUser,
  getProjectStatusForUser,
  getLastMessageSender,
  createProjectRecord,
  updateProjectTheme,
  listTemplates,
  type ProjectSummary,
  type PublicProjectSummary,
}

// Everything another person (or another project) gets of an app goes without its owner's backend.
export const duplicateProject = (projectId: string, userId: string) => duplicateRow(projectId, userId, withoutBackend)

export async function getPublicProjectBySlug(slug: string) {
  const project = await publicRow(slug)
  return project && { ...project, previewScreens: withoutBackend(project.previewScreens, project.id) }
}

/** The gallery's app docs as others may have them, each good for as long as its project's updatedAt stays the same. */
let publicDocs = new Map<string, { updatedAt: number; previewScreens: unknown }>()

/** Which projects are public is read every time; an app doc only when its project changed, as the docs are nearly all of the bytes. */
export async function listPublicProjects() {
  const rows = await publicRows()
  const known = publicDocs
  const current = (p: PublicProjectSummary) => {
    const doc = known.get(p.id)
    return doc?.updatedAt === p.updatedAt.getTime() ? doc : undefined
  }
  const fetched = await getProjectDocs(rows.filter((p) => !current(p)).map((p) => p.id))
  const docs: typeof publicDocs = new Map()
  for (const p of rows) {
    const doc = current(p) ?? (fetched.has(p.id) ? { updatedAt: p.updatedAt.getTime(), previewScreens: withoutBackend(fetched.get(p.id), p.id) } : undefined)
    if (doc) docs.set(p.id, doc)
  }
  publicDocs = docs
  return rows.flatMap(({ updatedAt: _, ...p }) => {
    const doc = docs.get(p.id)
    return doc ? [{ ...p, previewScreens: doc.previewScreens }] : []
  })
}

export async function getProjectExportZip(
  userId: string,
  projectId: string
): Promise<{ buffer: Buffer; filename: string } | null> {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)

  if (!project) return null

  const doc = readAppDoc(project.previewScreens)
  const exported = await buildExportFileMap(project.id, project.name, doc, { selfHost: true })
  const zip = await zipFileMap(exported.files, exported.binaries)
  const filename = `${slug(project.name)}.zip`

  return { buffer: zip, filename }
}
