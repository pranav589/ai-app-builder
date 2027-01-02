import { eq } from "drizzle-orm"
import { db, projects } from "@/db"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { securityReport, type SecurityReport } from "@app/shared/app-runtime/security-report"

export async function getSecurityReport(projectId: string): Promise<SecurityReport> {
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) throw Object.assign(new Error("Project not found."), { status: 404 })
  const doc = readAppDoc(project.previewScreens)
  return securityReport(doc.data?.collections ?? [], doc.backend.provider !== "local", doc.data?.roles)
}

