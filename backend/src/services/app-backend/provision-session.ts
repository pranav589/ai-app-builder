import { randomBytes } from "node:crypto"
import { eq } from "drizzle-orm"

import { db, messages, projects } from "@/db"
import { convertBackend } from "@/lib/agent/backend-conversion"
import type { LiveRun } from "@/lib/agent/registry"
import { BACKEND_SERVICE_INFO, type BackendProviderId, type BackendService } from "@app/shared/app-backend/providers"
import { readAppDoc, type BackendLayout } from "@app/shared/app-runtime/app-doc"
import { waiveRun } from "../usage/context"
import { PROXIED_PREFIX } from "./postgres-data/data"
import { backendInfo, getBackend, saveBackend, sealEnv, setDocBackend } from "./app-backend"
import type { AppEnv } from "./contract"
import type { BackendProvider } from "./types"
import { traceSpan } from "../tracing/context"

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
  provider: Pick<BackendProvider, "syncSchema" | "schemaHash" | "server">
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
  let layout: BackendLayout = readAppDoc(project.previewScreens).backend

  const save = (patch: Parameters<typeof saveBackend>[2]) => saveBackend(projectId, providerId, patch)
  const emitInfo = (row: Awaited<ReturnType<typeof getBackend>>) => {
    const info = backendInfo(row, layout)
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
    const result = await traceSpan("step", `set up ${label} project`, () => input.setup({ appName: project.name, previous, say, remember: (id, name, env) => save({ externalProjectId: id, externalProjectName: name, ...(env ? { envEnc: sealEnv(env) } : {}) }) }))

    // Tables for the app's data model, seeded once.
    const doc = readAppDoc(project.previewScreens)
    // An app that was connected through this server has tables under the old names, which its installed builds use.
    // A doc that says "local" over a connected row is a retry or a restored version: only a proxied app was ever given a key.
    const proxied = !!previous?.connectedAt && (doc.backend.provider !== "local" || !!previous.appKey)
    const tablePrefix = doc.backend.direct ? doc.backend.tablePrefix : proxied ? PROXIED_PREFIX : ""
    const backend = { provider: providerId, projectRef: result.externalProjectId, direct: true as const, ...(tablePrefix ? { tablePrefix } : {}) }
    say("Creating the app's tables, access rules and sample data")
    const model = doc.data
    if (model) await traceSpan("step", "create tables and rules", () => input.provider.syncSchema(result.env, model, backend))

    const row = await save({
      status: "ready",
      externalProjectId: result.externalProjectId,
      externalProjectName: result.externalProjectName,
      envEnc: sealEnv(result.env),
      schemaHash: doc.data ? input.provider.schemaHash(doc.data, backend) : null,
      error: null,
      connectedAt: previous?.connectedAt ?? new Date(),
    })
    // The app's server functions, when it declares any (sync does nothing otherwise). The project may be a new one, so a
    // hash recorded for an earlier project says nothing about this one. Not fatal: the next change retries it.
    if (row && input.provider.server) {
      say("Setting up the app's server")
      const server = input.provider.server
      await traceSpan("step", "set up server functions", () => server.sync(projectId, { ...row, serverHash: null }, doc)).catch((e) => console.error("server functions (connect) failed", projectId, e))
    }
    // The app now runs on this provider in the preview (and in exports).
    await setDocBackend(projectId, backend)
    layout = backend
    emitInfo(row)

    const conversion = await convertBackend(run, projectId, doc.backend).catch(async (e) => {
      console.error("backend-conversion (connect) failed", projectId, e)
      // The run still ends normally, so without this the calls made before the crash would be billed.
      waiveRun()
      // The code still runs on what it was written for, so the app must say so too.
      await setDocBackend(projectId, doc.backend)
      layout = doc.backend
      throw new ProvisionError(`The ${label} project is ready, but the app's code couldn't be switched to it. Try connecting again.`)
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
