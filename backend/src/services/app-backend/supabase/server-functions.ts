import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import { API_FUNCTION } from "@app/shared/manifest/server-client"
import type { ServerConfig } from "@app/shared/manifest/server"
import { readEnv, saveBackend, type BackendRow } from "../app-backend"
import { withDirect } from "../postgres-data/pool"
import { API_LIMIT_SQL, apiFunctionSource, serverHash } from "./api-function"
import { getAccessToken } from "./connect"
import { deleteFunction, deployFunction } from "./management"

// Brings a direct Supabase app's server side in line with its manifest: the API function and its call limit deployed
// when the app declares APIs, removed when it no longer does. Deploying needs the owner's Supabase token, so it runs
// on the builder's side after a change, like the schema sync, and only when the hash says something changed.

export async function syncServerFunctions(projectId: string, row: BackendRow, server: ServerConfig | undefined) {
  const hasApis = Object.keys(server?.apis ?? {}).length > 0
  // Nothing was ever deployed and nothing is wanted.
  if (!hasApis && !row.serverHash) return
  const hash = serverHash(server)
  if (hash === row.serverHash || !row.externalProjectId) return

  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId)).limit(1)
  const token = project?.userId ? await getAccessToken(project.userId) : null
  if (!token) throw new Error("no Supabase token for the app's owner")

  if (hasApis) {
    await withDirect(readEnv(row), (sql) => sql.unsafe(API_LIMIT_SQL))
    await deployFunction(token, row.externalProjectId, API_FUNCTION, apiFunctionSource(server!))
  } else {
    await deleteFunction(token, row.externalProjectId, API_FUNCTION)
  }
  await saveBackend(projectId, row.provider, { serverHash: hash })
}
