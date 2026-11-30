import { randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"

import { db, messages, projects } from "@/db"
import { convertBackend } from "@/lib/agent/backend-conversion"
import type { LiveRun } from "@/lib/agent/registry"
import { BACKEND_SERVICE_INFO, type BackendProviderId, type BackendService } from "@app/shared/app-backend/providers"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { modelSchemaHash } from "@app/shared/app-runtime/data-model"
import { backendInfo, getBackend, saveBackend, sealEnv, setDocBackend } from "./app-backend"
import type { AppEnv } from "./contract"
import type { BackendProvider } from "./types"

// Everything about setting a backend up that isn't specific to one provider:
// the app_backends row, progress in the chat, the app's tables, pointing the
// app at the backend and converting its code. A provider supplies only `setup`,
// which creates (or finds) its project and returns the credentials.

/** A setup that can't finish for a reason the creator can act on. `message` is shown to them as is. */
export class ProvisionError extends Error {
  constructor(
    message: string,
    /** The account link is gone or rejected: the creator must connect again, and the Connect button says so. */
    readonly reconnect = false
  ) {
    super(message)
  }
}

export type ProvisionResult = { externalProjectId: string; externalProjectName: string; env: AppEnv }

type Previous = Awaited<ReturnType<typeof getBackend>>

const msgId = () => `msg-${Date.now()}-${randomBytes(3).toString("hex")}`

export async function runProvisionSession(input: {
  providerId: BackendProviderId
  /** The provider's name as the creator knows it. */
  label: string
  run: LiveRun
  projectId: string
  services: BackendService[]
  syncSchema: BackendProvider["syncSchema"]
  /**
   * Creates or repairs the provider's project. `say` adds a progress line to the chat;
   * `remember` records the project (and any credentials known so far) as soon as it exists, so a retry after a later failure reuses it.
   */
  setup: (ctx: { appName: string; previous: Previous; say: (line: string) => void; remember: (externalProjectId: string, name: string, env?: AppEnv) => Promise<unknown> }) => Promise<ProvisionResult>
}) {
  const { providerId, label, run, projectId, services } = input
  const [project] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) throw new Error("project not found")
  const previous = await getBackend(projectId)

  const save = (patch: Parameters<typeof saveBackend>[2]) => saveBackend(projectId, providerId, patch)
  const emitInfo = (row: Awaited<ReturnType<typeof getBackend>>) => {
    const info = backendInfo(row)
    if (info) run.emit({ type: "backend", backend: info })
  }

  const messageId = msgId()
  let text = ""
  let lastLine = ""
  const say = (line: string) => {
    const clean = line.replace(/[<>]/g, "").trim()
    if (!clean || clean === lastLine) return
    lastLine = clean
    const delta = `${text ? "\n" : ""}- ${clean}`
    text += delta
    run.emit({ type: "text", id: messageId, delta })
    run.emit({ type: "status", text: clean })
  }
  const finish = async (final: string) => {
    const body = `${final}${text ? `\n\n${text}` : ""}`
    const [row] = await db
      .insert(messages)
      .values({ id: messageId, projectId, sender: "assistant", text: body, type: "standard", pipelineData: { backend: true } })
      .returning()
    run.emit({
      type: "message_done",
      message: { id: row.id, sender: "assistant", kind: "standard", text: row.text, createdAt: row.createdAt.toISOString() },
    })
  }

  emitInfo(await save({ status: "provisioning", services, error: null }))
  run.emit({ type: "message_start", id: messageId })
  run.emit({ type: "status", text: `Connecting to ${label}` })

  try {
    const result = await input.setup({ appName: project.name, previous, say, remember: (id, name, env) => save({ externalProjectId: id, externalProjectName: name, ...(env ? { envEnc: sealEnv(env) } : {}) }) })

    // Tables for the app's data model, seeded once.
    const doc = readAppDoc(project.previewScreens)
    say("Creating the app's tables and sample data")
    if (doc.data) await input.syncSchema(result.env, doc.data)

    const row = await save({
      status: "ready",
      externalProjectId: result.externalProjectId,
      externalProjectName: result.externalProjectName,
      envEnc: sealEnv(result.env),
      schemaHash: doc.data ? modelSchemaHash(doc.data) : null,
      error: null,
      connectedAt: previous?.connectedAt ?? new Date(),
    })
    // The app now runs on this provider in the preview (and in exports).
    await setDocBackend(projectId, { provider: providerId, projectRef: result.externalProjectId })
    emitInfo(row)

    const conversion = await convertBackend(run, projectId, "connect").catch((e) => {
      console.error("backend-conversion (connect) failed", projectId, e)
      return { converted: false, message: undefined }
    })

    await finish(
      `Your app is connected to **${label}**. ${services.map((s) => BACKEND_SERVICE_INFO[s].label).join(", ")} ${services.length === 1 ? "is" : "are"} live in the project **${result.externalProjectName}**, and the preview now stores, loads and syncs real data there.${conversion.message ? ` ${conversion.message}` : ""}`
    )
  } catch (e) {
    let reason: string
    if (e instanceof ProvisionError && e.reconnect) {
      reason = "reconnect"
      await finish(e.message)
    } else if (e instanceof ProvisionError) {
      reason = e.message
      await finish(`I couldn't finish the ${label} setup. ${e.message}`)
    } else {
      console.error("backend setup failed", providerId, projectId, e)
      reason = `Something went wrong while setting up ${label}. Please try again.`
      await finish(`I couldn't finish the ${label} setup. ${reason}`)
    }
    emitInfo(await save({ status: previous?.status === "ready" ? "ready" : "error", error: reason }))
  }
}
