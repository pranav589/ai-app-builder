import type { AppDoc, BackendConfig } from "@app/shared/app-runtime/app-doc"
import type { FileMap } from "@app/shared/verify/types"
import type { AppClient } from "./app-client"
import { builderUrl } from "../app-project/with-backend"
import { ensureAppKey, getBackend, readEnv } from "./app-backend"
import { AppBackendError } from "./contract"
import { providerFor } from "./registry"

/** The values an app's client is written with (AppClient.files): only ones that are safe to ship inside an app. */
export async function clientConfig(projectId: string, backend: BackendConfig): Promise<Record<string, string>> {
  const row = await getBackend(projectId)
  if (!row) throw new AppBackendError("No backend is connected for this project.", 409)
  if (backend.direct) return providerFor(row).publicConfig(readEnv(row))
  return { API_URL: `${await builderUrl()}/api/app-runtime/${encodeURIComponent(projectId)}`, APP_KEY: await ensureAppKey(row) }
}

/** A connected app's client files for a rebuild, which starts its platform files over. Without a backend to read the values from, the app keeps the files it has. */
export async function backendClientFiles(projectId: string, doc: AppDoc, client: AppClient): Promise<FileMap> {
  const kept = Object.fromEntries(client.paths.flatMap((p) => (doc.files?.[p] === undefined ? [] : [[p, doc.files[p]]])))
  if (!(await getBackend(projectId))) return kept
  return { ...kept, ...client.files({ appSlug: projectId, config: await clientConfig(projectId, doc.backend) }) }
}
