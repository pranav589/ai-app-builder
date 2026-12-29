import { createHash } from "node:crypto"
import { eq } from "drizzle-orm"

import { db, projects } from "@/db"
import { AI_FUNCTION } from "@app/shared/manifest/ai-client"
import { API_FUNCTION } from "@app/shared/manifest/server-client"
import { PAYMENT_FUNCTION } from "@app/shared/manifest/payments-client"
import { APP_PAYMENT_PROVIDER } from "@app/shared/payments/providers"
import { usesAi, type ServerConfig } from "@app/shared/manifest/server"
import type { AppDoc } from "@app/shared/app-runtime/app-doc"
import { readEnv, saveBackend, type BackendRow } from "../app-backend"
import { withDirect } from "../postgres-data/pool"
import { aiFunctionSource } from "./ai-function"
import { API_LIMIT_SQL, apiFunctionSource } from "./api-function"
import { getAccessToken } from "./connect"
import { paymentFunctionSource } from "./payment-function"
import { deleteFunction, deployFunction } from "./management"

// Brings a direct Supabase app's server side in line with its manifest and data model: the API function (server.apis)
// and the AI function (server.ai), with the call limit they share, and the payment function (payment rules), each
// deployed when the app declares it and removed when it no longer does. Deploying needs the owner's Supabase token, so
// it runs on the builder's side after a change, like the schema sync, and only when the hash says something changed.

const hasApis = (server: ServerConfig | undefined) => Object.keys(server?.apis ?? {}).length > 0
const hasPayments = (doc: AppDoc) => !!doc.data?.collections.some((c) => c.payment)

/** Changes exactly when what is deployed for the app's server side would change. */
export const serverHash = (doc: AppDoc) => {
  const server = doc.manifest?.server
  const apis = hasApis(server)
  const ai = usesAi(server)
  const payments = hasPayments(doc) ? paymentFunctionSource(doc.data!, doc.backend.tablePrefix ?? "", APP_PAYMENT_PROVIDER) : ""
  const parts = [apis ? apiFunctionSource(server!) : "", ai ? aiFunctionSource(server!) : "", apis || ai ? API_LIMIT_SQL : "", payments]
  return createHash("sha256").update(parts.join("")).digest("hex").slice(0, 16)
}

export async function syncServerFunctions(projectId: string, row: BackendRow, doc: AppDoc) {
  const server = doc.manifest?.server
  const apis = hasApis(server)
  const ai = usesAi(server)
  const payments = hasPayments(doc)
  // Nothing was ever deployed and nothing is wanted.
  if (!apis && !ai && !payments && !row.serverHash) return
  const hash = serverHash(doc)
  if (hash === row.serverHash || !row.externalProjectId) return
  const ref = row.externalProjectId

  const [project] = await db.select({ userId: projects.userId }).from(projects).where(eq(projects.id, projectId)).limit(1)
  const token = project?.userId ? await getAccessToken(project.userId) : null
  if (!token) throw new Error("no Supabase token for the app's owner")

  if (apis || ai) await withDirect(readEnv(row), (sql) => sql.unsafe(API_LIMIT_SQL))
  await (apis ? deployFunction(token, ref, API_FUNCTION, apiFunctionSource(server!)) : deleteFunction(token, ref, API_FUNCTION))
  await (ai ? deployFunction(token, ref, AI_FUNCTION, aiFunctionSource(server!)) : deleteFunction(token, ref, AI_FUNCTION))
  await (payments ? deployFunction(token, ref, PAYMENT_FUNCTION, paymentFunctionSource(doc.data!, doc.backend.tablePrefix ?? "", APP_PAYMENT_PROVIDER)) : deleteFunction(token, ref, PAYMENT_FUNCTION))
  await saveBackend(projectId, row.provider, { serverHash: hash })
}

/** Where the app's function `name` answers, for a webhook set up outside the app. */
export const functionUrl = (row: BackendRow, name: string) => `${readEnv(row).SUPABASE_URL}/functions/v1/${name}`
