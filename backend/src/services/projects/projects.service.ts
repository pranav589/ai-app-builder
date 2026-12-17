import { and, eq } from "drizzle-orm"
import { db, projects } from "@/db"
import {
  createProjectRecord,
  deleteProjectForUser,
  duplicateProject as duplicateRow,
  getLastMessageSender,
  getProjectForUser,
  getProjectStatusForUser,
  getPublicProjectBySlug as publicRow,
  listProjectsForUser,
  listPublicProjects as publicRows,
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
  type ProjectSummary,
  type PublicProjectSummary,
}

// Everything another person (or another project) gets of an app goes without its owner's backend.
export const duplicateProject = (projectId: string, userId: string) => duplicateRow(projectId, userId, withoutBackend)

export async function getPublicProjectBySlug(slug: string) {
  const project = await publicRow(slug)
  return project && { ...project, previewScreens: withoutBackend(project.previewScreens, project.id) }
}

export async function listPublicProjects() {
  const rows = await publicRows()
  return rows.map((p) => ({ ...p, previewScreens: withoutBackend(p.previewScreens, p.id) }))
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
