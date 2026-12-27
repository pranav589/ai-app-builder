import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import type { ServerKeysView } from "@app/shared/api-types"
import { readAppDoc } from "@app/shared/app-runtime/app-doc"
import { getBackend } from "../app-backend"
import { AppBackendError } from "../contract"
import { getAccessToken, markRevoked } from "./connect"
import { deleteSecrets, listSecretNames, setSecrets, SupabaseApiError, SupabaseRevokedError } from "./management"

// The keys an app's server side needs (manifest `server.secrets`), kept in its Supabase project's secret store. A
// value goes from the creator's browser through here to Supabase and is never stored or logged by Tendril, and
// nothing reads it back: the view only says whether each declared key is set.

const MAX_VALUE = 4000

async function declaredKeys(projectId: string) {
  const [project] = await db.select({ doc: projects.previewScreens }).from(projects).where(eq(projects.id, projectId)).limit(1)
  if (!project) throw new AppBackendError("Project not found.", 404)
  return readAppDoc(project.doc).manifest?.server?.secrets ?? {}
}

/** The app's Supabase project, or null while it has no Supabase backend that is ready. */
async function readyRef(projectId: string) {
  const backend = await getBackend(projectId)
  return backend?.provider === "supabase" && backend.status === "ready" ? backend.externalProjectId : null
}

async function tokenFor(userId: string) {
  const token = await getAccessToken(userId)
  if (!token) throw new AppBackendError("Connect your Supabase account again from Integrations, then set the key.", 409)
  return token
}

async function onSupabase<T>(userId: string, call: () => Promise<T>): Promise<T> {
  try {
    return await call()
  } catch (e) {
    if (e instanceof SupabaseRevokedError) {
      await markRevoked(userId)
      throw new AppBackendError("Supabase no longer accepts this connection. Connect your account again from Integrations.", 409)
    }
    // A connection made before Tendril asked for secret access can read the names but not set a key.
    if (e instanceof SupabaseApiError && e.status === 403 && /scope/i.test(e.message)) {
      throw new AppBackendError("Your Supabase connection doesn't allow setting keys yet. Connect your Supabase account again from Integrations, then set the key.", 409)
    }
    if (e instanceof SupabaseApiError) throw new AppBackendError(e.message, 502)
    throw e
  }
}

export async function getServerKeys(projectId: string, userId: string): Promise<ServerKeysView> {
  const [declared, ref] = await Promise.all([declaredKeys(projectId), readyRef(projectId)])
  const names = Object.keys(declared)
  const set = new Set(ref && names.length ? await onSupabase(userId, async () => listSecretNames(await tokenFor(userId), ref)) : [])
  return {
    backend: ref ? "ready" : "none",
    keys: Object.entries(declared).map(([name, k]) => ({ name, label: k.label, help: k.help ?? null, url: k.url ?? null, set: set.has(name) })),
  }
}

async function forDeclared(projectId: string, userId: string, name: string) {
  if (!Object.hasOwn(await declaredKeys(projectId), name)) throw new AppBackendError("This app doesn't use that key.", 404)
  const ref = await readyRef(projectId)
  if (!ref) throw new AppBackendError("Add a Supabase backend to this app first: keys are kept in its Supabase project.", 409)
  return { token: await tokenFor(userId), ref }
}

export async function setServerKey(projectId: string, userId: string, name: string, value: string) {
  const v = value.trim()
  if (!v) throw new AppBackendError("Paste the key first.")
  if (v.length > MAX_VALUE) throw new AppBackendError("That is too long to be a key.")
  const { token, ref } = await forDeclared(projectId, userId, name)
  await onSupabase(userId, () => setSecrets(token, ref, [{ name, value: v }]))
  return getServerKeys(projectId, userId)
}

export async function clearServerKey(projectId: string, userId: string, name: string) {
  const { token, ref } = await forDeclared(projectId, userId, name)
  await onSupabase(userId, () => deleteSecrets(token, ref, [name]))
  return getServerKeys(projectId, userId)
}
