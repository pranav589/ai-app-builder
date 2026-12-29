import { randomBytes } from "node:crypto"

import type { LiveRun } from "@/lib/agent/registry"
import type { BackendService } from "@app/shared/app-backend/providers"
import { readEnv } from "../app-backend"
import type { AppEnv } from "../contract"
import { ProvisionError, runProvisionSession } from "../provision-session"
import { regionGroup } from "./config"
import { DELETE_ACCOUNT, DELETE_ACCOUNT_SOURCE } from "./delete-account"
import { getAccessToken, markRevoked } from "./connect"
import { deployFunction, enableAutoconfirm, createProject, getApiKeys, getPooler, getProject, listOrganizations, SupabaseApiError, SupabaseRevokedError } from "./management"
import { ensureBucket } from "./storage"
import { functionUrl, syncServerFunctions } from "./server-functions"
import { supabaseKeys } from "./server-keys"
import { schemaHash, syncSchema } from "./sync"

// Sets up a Supabase project for an app through the Management API: no AI
// involved, the steps are fixed. The database password is only known at
// creation time, so it is stored (encrypted, with the rest of the project's
// credentials) the moment the project exists, and a retry reuses that project.

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const POLL_MS = 5_000
const WAIT_MS = 4 * 60_000

/** Supabase project names allow far more than we need; keep it readable. */
const projectName = (appName: string) => appName.replace(/\s+/g, " ").trim().slice(0, 60) || "My app"

async function waitUntilActive(token: string, ref: string, say: (line: string) => void) {
  const deadline = Date.now() + WAIT_MS
  say("Waiting for the database to start (usually 1-2 minutes)")
  while (Date.now() < deadline) {
    const { status } = await getProject(token, ref)
    if (status === "ACTIVE_HEALTHY") return
    if (status === "INIT_FAILED" || status === "REMOVED") throw new ProvisionError("Supabase couldn't start the project. Check it in your Supabase dashboard, then try again.")
    await sleep(POLL_MS)
  }
  throw new ProvisionError("Supabase is still starting the project. Try again in a minute.")
}

/** The environment the app's runtime reads (see ./services.ts); DB_PASSWORD is kept only so a repair can rebuild the connection strings. */
async function buildEnv(token: string, ref: string, password: string): Promise<AppEnv> {
  const [keys, pooler] = await Promise.all([getApiKeys(token, ref), getPooler(token, ref)])
  if (!keys.anon || !keys.serviceRole || !pooler) throw new ProvisionError("Supabase didn't return the project's keys yet. Try again in a minute.")
  const url = (port: number) => `postgresql://${pooler.db_user}:${encodeURIComponent(password)}@${pooler.db_host}:${port}/${pooler.db_name}`
  return {
    DATABASE_URL: url(6543),
    DIRECT_URL: url(5432),
    SUPABASE_URL: `https://${ref}.supabase.co`,
    ...(keys.publishable ? { SUPABASE_PUBLISHABLE_KEY: keys.publishable } : {}),
    SUPABASE_ANON_KEY: keys.anon,
    SUPABASE_SERVICE_ROLE_KEY: keys.serviceRole,
    DB_PASSWORD: password,
  }
}

export async function runBackendSetup(run: LiveRun, projectId: string, userId: string, services: BackendService[]) {
  await runProvisionSession({
    providerId: "supabase",
    label: "Supabase",
    run,
    projectId,
    services,
    provider: { syncSchema, schemaHash, server: { sync: syncServerFunctions, keys: supabaseKeys, functionUrl } },
    setup: async ({ appName, previous, say, remember }) => {
      const token = await getAccessToken(userId)
      if (!token) throw new ProvisionError("I couldn't reach your Supabase account. Connect it again from **Connect Backend**, then I'll finish the setup.", true)
      try {
        let ref = previous?.provider === "supabase" ? previous.externalProjectId : null
        let password = ref && previous?.envEnc ? readEnv(previous).DB_PASSWORD : undefined
        // Without the password a project can't be reconnected to; start a fresh one.
        if (!password) ref = null
        let name = previous?.externalProjectName ?? projectName(appName)

        if (!ref) {
          const [org] = await listOrganizations(token)
          if (!org) throw new ProvisionError("Your Supabase account has no organization to create the project in. Create one at supabase.com, then try again.")
          say("Creating the Supabase project")
          password = randomBytes(18).toString("base64url")
          const created = await createProject(token, { name, organization_slug: org.slug, db_pass: password, region: regionGroup() })
          ref = created.ref
          name = created.name
          await remember(ref, name, { DB_PASSWORD: password })
        }

        await waitUntilActive(token, ref, say)
        say("Collecting the project's connection settings")
        const env = await buildEnv(token, ref, password!)

        say("Setting up sign-in and file storage")
        await enableAutoconfirm(token, ref)
        await ensureBucket(env)
        await deployFunction(token, ref, DELETE_ACCOUNT, DELETE_ACCOUNT_SOURCE).catch((e) => {
          // The rest of the backend works without it, and connecting again retries.
          console.error("deploying the delete-account function failed", ref, e)
          say("Account deletion couldn't be set up. Connect Supabase again to allow it, then retry.")
        })
        return { externalProjectId: ref, externalProjectName: name, env }
      } catch (e) {
        if (e instanceof SupabaseRevokedError) {
          await markRevoked(userId)
          throw new ProvisionError("Supabase no longer accepts this connection (it may have been removed in your Supabase settings). Connect your account again to finish the setup.", true)
        }
        if (e instanceof SupabaseApiError) throw new ProvisionError(e.message)
        throw e
      }
    },
  })
}
