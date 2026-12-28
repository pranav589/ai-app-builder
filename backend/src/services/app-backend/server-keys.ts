import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import type { ServerKeysView } from "@app/shared/api-types"
import { providerInfo } from "@app/shared/app-backend/providers"
import { PAYMENT_FUNCTION } from "@app/shared/manifest/payments-client"
import { APP_PAYMENT_PROVIDER, paymentKeyInfo } from "@app/shared/payments/providers"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { getBackend } from "./app-backend"
import { AppBackendError } from "./contract"
import { providerFor } from "./registry"

// The keys an app's server side needs (manifest `server.secrets`), kept in its backend's own secret store
// (BackendProvider.server.keys), plus its payment provider's for an app with payment rules. A value goes from the
// creator's browser through here to the provider and is never stored or logged by Tendril, and nothing reads it back:
// the view only says whether each declared key is set.

const MAX_VALUE = 4000

/** The app's manifest `server` section, whether the app talks to its backend directly, and whether it takes payments. */
export async function appServer(projectId: string) {
  const [project] = await db.select({ doc: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) throw new AppBackendError("Project not found.", 404)
  const doc = readAppDoc(project.doc)
  return { server: doc.manifest?.server, direct: !!doc.backend.direct, payments: !!doc.data?.collections.some((c) => c.payment) }
}

/** The keys the app declares, plus its payment provider's when it takes payments. */
async function declared(projectId: string) {
  const { server, direct, payments } = await appServer(projectId)
  const store = await keyStore(projectId, direct)
  const webhook = () => (store ? store.server.functionUrl(store.row, PAYMENT_FUNCTION) : "(shown once the app has a backend)")
  return { keys: { ...(server?.secrets ?? {}), ...(payments ? paymentKeyInfo(APP_PAYMENT_PROVIDER, webhook()) : {}) }, store }
}

/** Where the app's keys are kept: a ready backend it talks to directly, whose provider has a server side. Null otherwise. */
export async function keyStore(projectId: string, direct: boolean) {
  const row = await getBackend(projectId)
  const server = row && direct && row.status === "ready" ? providerFor(row).server : undefined
  return row && server ? { row, keys: server.keys, server } : null
}

export async function getServerKeys(projectId: string, userId: string): Promise<ServerKeysView> {
  const { keys, store } = await declared(projectId)
  const names = Object.keys(keys)
  const set = new Set(store && names.length ? await store.keys.setNames(userId, store.row, names) : [])
  return {
    backend: store ? "ready" : "none",
    provider: store ? providerInfo(store.row.provider).label : null,
    keys: Object.entries(keys).map(([name, k]) => ({ name, label: k.label, help: k.help ?? null, url: k.url ?? null, set: set.has(name) })),
  }
}

async function storeFor(projectId: string, name: string) {
  const { keys, store } = await declared(projectId)
  if (!Object.hasOwn(keys, name)) throw new AppBackendError("This app doesn't use that key.", 404)
  if (!store) throw new AppBackendError("Add a backend to this app first: its keys are kept there.", 409)
  return store
}

export async function setServerKey(projectId: string, userId: string, name: string, value: string) {
  const v = value.trim()
  if (!v) throw new AppBackendError("Paste the key first.")
  if (v.length > MAX_VALUE) throw new AppBackendError("That is too long to be a key.")
  const { row, keys } = await storeFor(projectId, name)
  await keys.set(userId, row, { [name]: v })
  return getServerKeys(projectId, userId)
}

export async function clearServerKey(projectId: string, userId: string, name: string) {
  const { row, keys } = await storeFor(projectId, name)
  await keys.clear(userId, row, [name])
  return getServerKeys(projectId, userId)
}
