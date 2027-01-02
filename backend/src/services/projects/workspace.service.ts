import { and, asc, eq } from "drizzle-orm"
import { db, messages, projects } from "@/db"
import { signedDownloadUrl } from "../storage"
import { toStoredMessage } from "../agent/orchestrator"
import type { AgentPhase } from "@app/shared/agent/types"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { backendInfo, getBackend } from "../app-backend/app-backend"
import { providerStatuses } from "../app-backend/backend.service"
import { KIT_PATH } from "../app-project/kit"
import { platformKitUpdates } from "../app-project/platform-kits"
import { withBackend } from "../app-project/with-backend"

const PHASES: AgentPhase[] = ["draft", "planning", "awaiting_approval", "generating", "ready"]
const normalizePhase = (s: string | null): AgentPhase => (PHASES.includes(s as AgentPhase) ? (s as AgentPhase) : "draft")

export async function getWorkspaceData(userId: string, projectId: string) {
  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.userId, userId)))
    .limit(1)

  if (!project) return null

  const [assets, history, backendRow, backendProviders] = await Promise.all([
    Promise.all(
      (project.assets ?? []).map(async (a) => ({
        id: a.id,
        name: a.name,
        type: a.type,
        size: a.size,
        url: await signedDownloadUrl(a.key).catch(() => null),
      }))
    ),
    db
      .select()
      .from(messages)
      .where(eq(messages.projectId, project.id))
      .orderBy(asc(messages.createdAt))
      .limit(200),
    getBackend(project.id).catch(() => null),
    providerStatuses(userId),
  ])

  const doc = readAppDoc(project.previewScreens)
  // withBackend() only swaps anything in for apps generated before the
  // backend-conversion redesign (agent/backend-conversion.ts): once an app
  // has been converted, its stored files already call lib/api.ts for real
  // (the Code tab shows exactly what's running), so this is a no-op.
  const withData = await withBackend(project.id, doc.files ?? {})
  // The kit as the next save will have it: what the canvas lets people change is what the current one can do.
  const files = withData.files[KIT_PATH] ? { ...withData.files, ...platformKitUpdates(withData.files) } : withData.files
  const data = {
    id: project.id,
    name: project.name,
    prompt: project.prompt ?? "",
    phase: normalizePhase(project.status),
    platform: project.platform,
    createdAt: project.createdAt.toISOString(),
    assets,
    screens: doc.screens,
    themes: doc.themes ?? null,
    dataModel: doc.data ?? null,
    files,
    backend: doc.backend,
    backendInfo: backendInfo(backendRow, doc.backend),
    backendProviders,
    isPublic: project.isPublic,
    publicSlug: project.publicSlug,
    designDoc: project.designDoc,
  }

  const firstUser = history.findIndex((m) => m.sender === "user")
  const chat = history.map((m, i) => ({
    ...toStoredMessage(m),
    assets: i === firstUser ? assets : undefined,
  }))

  return { project: data, messages: chat }
}
