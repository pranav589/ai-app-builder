import { createHash } from "node:crypto"
import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import { AI_FUNCTION } from "@app/shared/manifest/ai-client"
import { API_FUNCTION } from "@app/shared/manifest/server-client"
import { usesAi, type ServerConfig } from "@app/shared/manifest/server"
import { readEnv, saveBackend, type BackendRow } from "../app-backend"
import { withDirect } from "../postgres-data/pool"
import { aiFunctionSource } from "./ai-function"
import { API_LIMIT_SQL, apiFunctionSource } from "./api-function"
import { getAccessToken } from "./connect"
import { deleteFunction, deployFunction } from "./management"

// Brings a direct Supabase app's server side in line with its manifest: the API function (server.apis) and the AI
// function (server.ai), with the call limit they share, deployed when the app declares them and removed when it no
// longer does. Deploying needs the owner's Supabase token, so it runs on the builder's side after a change, like the
// schema sync, and only when the hash says something changed.

const hasApis = (server: ServerConfig | undefined) => Object.keys(server?.apis ?? {}).length > 0

/** Changes exactly when what is deployed for the app's server side would change. */
export const serverHash = (server: ServerConfig | undefined) => {
  const apis = hasApis(server)
  const ai = usesAi(server)
  const parts = [apis ? apiFunctionSource(server!) : "", ai ? aiFunctionSource(server!) : "", apis || ai ? API_LIMIT_SQL : ""]
  return createHash("sha256").update(parts.join("")).digest("hex").slice(0, 16)
}

export async function syncServerFunctions(projectId: string, row: BackendRow, server: ServerConfig | undefined) {
  const apis = hasApis(server)
  const ai = usesAi(server)
  // Nothing was ever deployed and nothing is wanted.
  if (!apis && !ai && !row.serverHash) return
  const hash = serverHash(server)
  if (hash === row.serverHash || !row.externalProjectId) return
  const ref = row.externalProjectId

  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId)).limit(1)
  const token = project?.userId ? await getAccessToken(project.userId) : null
  if (!token) throw new Error("no Supabase token for the app's owner")

  if (apis || ai) await withDirect(readEnv(row), (sql) => sql.unsafe(API_LIMIT_SQL))
  await (apis ? deployFunction(token, ref, API_FUNCTION, apiFunctionSource(server!)) : deleteFunction(token, ref, API_FUNCTION))
  await (ai ? deployFunction(token, ref, AI_FUNCTION, aiFunctionSource(server!)) : deleteFunction(token, ref, AI_FUNCTION))
  await saveBackend(projectId, row.provider, { serverHash: hash })
}
