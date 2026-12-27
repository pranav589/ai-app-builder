import { eq, sql } from "drizzle-orm"
import { z } from "zod"

import { appAiAccess, db } from "@/db"
import type { AppAiView } from "@app/shared/api-types"
import { providerInfo } from "@app/shared/app-backend/providers"
import { AI_KEYS, publicHttpsProblem, usesAi } from "@app/shared/manifest/server"
import { AppBackendError } from "../app-backend/contract"
import { appServer, keyStore } from "../app-backend/server-keys"
import { DEFAULT_DAILY_CAP, hashToken, newToken, utcDay } from "./tendril-ai"

// The AI row of the Integrations panel: which AI an app's server side uses for `server.ai`. Either Tendril's (a token
// for /api/app-ai, paid with the creator's credits) or the creator's own OpenAI-compatible provider. Both live as keys
// in the app backend's own secret store (BackendProvider.server.keys); nothing reads a key back.

const OWN_KEYS = [AI_KEYS.apiKey, AI_KEYS.baseUrl, AI_KEYS.model]
const TENDRIL_KEYS = [AI_KEYS.tendrilToken, AI_KEYS.tendrilUrl]
export const MAX_DAILY_CAP = 500

const settings = z.discriminatedUnion("source", [
  z.object({ source: z.literal("tendril"), dailyCap: z.number().int().min(1).max(MAX_DAILY_CAP) }),
  z.object({
    source: z.literal("own"),
    apiKey: z.string().trim().max(4000).optional(),
    baseUrl: z.string().trim().max(300).optional(),
    model: z.string().trim().max(100).regex(/^[\w.:/@-]*$/, "That doesn't look like a model name.").optional(),
  }),
])

/** Where app servers reach this Tendril server's /api/app-ai, or null when it has no public https address. */
function tendrilAiUrl(projectId: string): string | null {
  const base = process.env.PUBLIC_API_URL?.trim().replace(/\/+$/, "")
  return base && !publicHttpsProblem(base) ? `${base}/api/app-ai/${encodeURIComponent(projectId)}` : null
}

async function context(projectId: string, userId: string) {
  const { server, direct } = await appServer(projectId)
  const store = await keyStore(projectId, direct)
  const set = new Set(store ? await store.keys.setNames(userId, store.row, [...OWN_KEYS, ...TENDRIL_KEYS]) : [])
  const [access] = await db.select().from(appAiAccess).where(eq(appAiAccess.projectId, projectId)).limit(1)
  return { declared: usesAi(server), store, set, access }
}

type Context = Awaited<ReturnType<typeof context>>

/** Clears those of `names` that are set: a provider may refuse to delete a key that isn't there. */
async function clearSet(userId: string, { store, set }: Context, names: string[]) {
  const present = names.filter((n) => set.has(n))
  if (store && present.length) await store.keys.clear(userId, store.row, present)
}

export async function getAppAi(projectId: string, userId: string): Promise<AppAiView> {
  const { declared, store, set, access } = await context(projectId, userId)
  const tendril = !!access && set.has(AI_KEYS.tendrilToken)
  return {
    declared,
    backend: store ? "ready" : "none",
    provider: store ? providerInfo(store.row.provider).label : null,
    // The function tries the creator's own key first, so a set key wins.
    source: set.has(AI_KEYS.apiKey) ? "own" : tendril ? "tendril" : null,
    baseUrlSet: set.has(AI_KEYS.baseUrl),
    modelSet: set.has(AI_KEYS.model),
    dailyCap: access?.dailyCap ?? null,
    spentToday: access && access.day === utcDay() ? Math.round(access.spentToday * 10) / 10 : 0,
    tendrilAvailable: !!tendrilAiUrl(projectId),
  }
}

export async function setAppAi(projectId: string, userId: string, body: unknown): Promise<AppAiView> {
  const parsed = settings.safeParse(body)
  if (!parsed.success) throw new AppBackendError(parsed.error.issues[0]?.message ?? "Those AI settings aren't valid.")
  const ctx = await context(projectId, userId)
  const { store, set, access } = ctx
  if (!store) throw new AppBackendError("Add a backend to this app first: its AI runs there.", 409)
  const { row, keys } = store
  const s = parsed.data

  if (s.source === "tendril") {
    const url = tendrilAiUrl(projectId)
    if (!url) throw new AppBackendError("Tendril's AI isn't available from this server yet. Use your own AI key instead.", 409)
    if (access && set.has(AI_KEYS.tendrilToken)) {
      await db.update(appAiAccess).set({ dailyCap: s.dailyCap, updatedAt: sql`now()` }).where(eq(appAiAccess.projectId, projectId))
    } else {
      // The key store first: a row whose token never reached the app would only leave the app refused.
      const token = newToken()
      await keys.set(userId, row, { [AI_KEYS.tendrilToken]: token, [AI_KEYS.tendrilUrl]: url })
      await db
        .insert(appAiAccess)
        .values({ projectId, tokenHash: hashToken(token), dailyCap: s.dailyCap })
        .onConflictDoUpdate({ target: appAiAccess.projectId, set: { tokenHash: hashToken(token), dailyCap: s.dailyCap, updatedAt: sql`now()` } })
    }
    await clearSet(userId, ctx, OWN_KEYS)
    return getAppAi(projectId, userId)
  }

  if (!s.apiKey && !set.has(AI_KEYS.apiKey)) throw new AppBackendError("Paste your AI provider's API key first.")
  if (s.baseUrl) {
    const problem = publicHttpsProblem(s.baseUrl)
    if (problem) throw new AppBackendError(`The base URL ${problem}`)
  }
  const values: Record<string, string> = {}
  if (s.apiKey) values[AI_KEYS.apiKey] = s.apiKey
  if (s.baseUrl) values[AI_KEYS.baseUrl] = s.baseUrl
  if (s.model) values[AI_KEYS.model] = s.model
  if (Object.keys(values).length) await keys.set(userId, row, values)
  // A field left empty keeps what is set (it can't be shown back to edit); turning the AI off clears it.
  await clearSet(userId, ctx, TENDRIL_KEYS)
  await db.delete(appAiAccess).where(eq(appAiAccess.projectId, projectId))
  return getAppAi(projectId, userId)
}

/** Turns the app's AI off: its keys go and Tendril's token stops working. */
export async function clearAppAi(projectId: string, userId: string): Promise<AppAiView> {
  await clearSet(userId, await context(projectId, userId), [...OWN_KEYS, ...TENDRIL_KEYS])
  await db.delete(appAiAccess).where(eq(appAiAccess.projectId, projectId))
  return getAppAi(projectId, userId)
}
