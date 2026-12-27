import { timingSafeEqual } from "node:crypto"
import { eq } from "drizzle-orm"

import { appBackends, db, projects } from "@/db"
import type { BackendProviderStatus } from "@app/shared/app-backend/providers"
import { readAppDoc, type AppDoc } from "@app/shared/app-runtime/app-doc"
import { convertBackend } from "../agent/backend-conversion"
import { activeRun } from "../agent/run-store"
import { backendInfo, getBackend, readEnv, saveBackend, setDocBackend, type BackendRow } from "./app-backend"
import { appOpFailure, runAppOp } from "./app-ops"
import { overLimit } from "./rate-limit"
import { listProviders, providerFor } from "./registry"

// What the routes do with an app's backend, whichever provider it's on: the
// row says which provider, and that provider's adapter does the work.

const sameKey = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const httpError = (message: string, status: number) => Object.assign(new Error(message), { status })

/** Every provider's link state for this creator, for the Connect dialog. */
export async function providerStatuses(userId: string): Promise<BackendProviderStatus[]> {
  return Promise.all(
    listProviders().map(async (p) => ({ id: p.id, configured: p.connect.isConfigured(), accountConnected: await p.connect.hasConnection(userId).catch(() => false) }))
  )
}

export async function getBackendStatus(userId: string, projectId: string) {
  const [row, providers, { backend }] = await Promise.all([getBackend(projectId), providerStatuses(userId), currentDoc(projectId)])
  return { providers, backend: backendInfo(row, backend) }
}

export async function disconnectBackend(userId: string, projectId: string, forgetAccount?: boolean) {
  if (await activeRun(projectId)) throw httpError("The agent is working on this app. Try again when it's done.", 409)

  const row = await getBackend(projectId)
  const previous = (await currentDoc(projectId)).backend
  await db.delete(appBackends).where(eq(appBackends.projectId, projectId))
  await setDocBackend(projectId, { provider: "local" })

  // Switches the app's screens back to local stores/useState, same version
  // commit that drops the backend client and un-wraps the root layout. Best-effort:
  // the disconnect itself already went through above either way.
  const conversion = await convertBackend(null, projectId, previous).catch((e) => {
    console.error("backend-conversion (disconnect) failed", projectId, e)
    return null
  })

  if (forgetAccount && row) await providerFor(row).connect.forget(userId)

  // No live run to stream the rewritten code on, so the client gets it in the response.
  return { files: conversion?.doc?.files, screens: conversion?.doc?.screens }
}

async function currentDoc(projectId: string) {
  const [project] = await db.select({ previewScreens: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  return readAppDoc(project?.previewScreens)
}

/** Runs one { op, ...args } call against the row's provider. */
async function runOp(row: BackendRow, projectId: string, body: unknown, session: string, appUrl: string, declaredOnly: boolean) {
  const op = typeof (body as { op?: unknown })?.op === "string" ? (body as { op: string }).op : ""
  try {
    const env = readEnv(row)
    const { data: model, backend } = await currentDoc(projectId)
    const provider = providerFor(row)
    if (!provider.proxy) throw httpError("This app talks to its backend directly.", 404)

    // The builder's preview asks for this on load, so new collections exist before the first write.
    if (op === "init" && !declaredOnly) {
      if (model && provider.schemaHash(model, backend) !== row.schemaHash) await provider.syncSchema(env, model, backend)
      return { result: null }
    }

    const services = provider.proxy.runtime({
      projectId,
      env,
      model,
      fileUrl: (key) => `${appUrl}/api/app-files/${encodeURIComponent(projectId)}/${key}`,
      resetRedirect: `${appUrl}/`,
    })
    const result = await runAppOp({ services, model, session, declaredOnly, appId: projectId }, body && typeof body === "object" ? (body as Record<string, unknown>) : null)
    return { result }
  } catch (e) {
    const failure = appOpFailure(e, `${projectId} ${op}`)
    throw httpError(failure.error, failure.status)
  }
}

/** A call from the builder's own preview: the owner, any collection. */
export async function handlePreviewDataOp(projectId: string, body: unknown, sessionHeader: string, appUrl: string) {
  const row = await getBackend(projectId)
  if (!row || row.status !== "ready" || !row.envEnc) throw httpError("This app isn't connected to a backend.", 409)
  return runOp(row, projectId, body, sessionHeader, appUrl, false)
}

/** A call from a built app: needs the app key, and only reaches collections the data model declares. */
export async function handleRuntimeDataOp(projectId: string, ip: string, appKey: string, sessionHeader: string, body: unknown, appUrl: string) {
  if (overLimit(`${projectId}:${ip}`, 240, 60_000)) throw httpError("Too many requests. Try again in a moment.", 429)

  const row = await getBackend(projectId)
  if (!row || row.status !== "ready" || !row.envEnc || !row.appKey || !sameKey(appKey, row.appKey)) {
    throw httpError("This app isn't connected to a backend.", 403)
  }
  return runOp(row, projectId, body, sessionHeader, appUrl, true)
}

export async function handleServeAppFile(projectId: string, fileKey: string) {
  const row = await getBackend(projectId)
  if (!row || row.status !== "ready" || !row.envEnc) throw httpError("Not found", 404)
  const { proxy } = providerFor(row)
  if (!proxy) throw httpError("Not found", 404)
  return proxy.readFile(readEnv(row), fileKey)
}

/**
 * After the app changed (a build, an edit, a restored version): bring a connected app's tables and access rules up to
 * date, and for a direct Supabase app its server side (the API function). Never fails the caller; a failure shows on
 * the backend's status and is retried after the next change.
 */
export async function syncBackendSchema(projectId: string) {
  try {
    const row = await getBackend(projectId)
    if (!row || row.status !== "ready" || !row.envEnc) return
    const doc = await currentDoc(projectId)
    // A version from before the app was connected was restored: its collections and APIs aren't the backend's.
    if (doc.backend.provider === "local") return
    await Promise.all([syncTables(projectId, row, doc), doc.backend.direct ? syncServer(projectId, row, doc) : undefined])
  } catch (e) {
    console.error("syncing the app's backend failed", projectId, e)
  }
}

async function syncTables(projectId: string, row: BackendRow, { data, backend }: AppDoc) {
  if (!data) return
  const provider = providerFor(row)
  // What the database holds, not the plan's hash: a changed field or rule must sync, a re-seed must not.
  const schemaHash = provider.schemaHash(data, backend)
  if (schemaHash === row.schemaHash) return
  try {
    await provider.syncSchema(readEnv(row), data, backend)
  } catch (e) {
    await saveBackend(projectId, row.provider, { error: "The database couldn't be updated with your latest changes. It's retried after your next change." })
    throw e
  }
  await saveBackend(projectId, row.provider, { schemaHash, error: null })
}

async function syncServer(projectId: string, row: BackendRow, doc: AppDoc) {
  const { syncServer } = providerFor(row)
  if (!syncServer) return
  try {
    await syncServer(projectId, row, doc.manifest?.server)
  } catch (e) {
    await saveBackend(projectId, row.provider, { error: "The app's server functions couldn't be updated. They're retried after your next change." })
    throw e
  }
}
