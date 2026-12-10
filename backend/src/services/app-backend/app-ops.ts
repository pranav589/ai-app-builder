import { AppBackendError, type AppRecord, type AppServices, type AppUser, type Scope } from "./contract"
import { isOpenAccess, resolveAccess } from "@app/shared/app-runtime/access"
import type { AccessRule, DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
import { normalizeQuery, type NormalizedQuery } from "@app/shared/app-runtime/query"

// The operations an app can run against its backend ({ op, ...args } in, a
// result out). One dispatcher shared by the builder's preview route, the
// public route exported apps call, and the self-host server shipped in a ZIP
// export (a provider's self-host files copy this file), so all three behave
// identically. It never knows which provider answers: the caller hands it that
// provider's AppServices. Imports stay limited to ./contract and the
// types-only/pure shared files copied beside it, for that reason.
//
// It is also the one place a collection's access rules (data-model-types.ts
// AccessSetting) are enforced. A collection without rules is "open" and takes
// exactly the code path it always did.

export type OpContext = {
  services: AppServices
  model?: DataModel | null
  /** The app end-user's session token from the provider's auth ("" when signed out). */
  session: string
  /** Callers outside the builder may only touch collections the data model declares, so a leaked key can't create arbitrary tables. */
  declaredOnly: boolean
  /** Identifies this app, so a resolved session is cached per app and never reused for another one. Without it nothing is cached. */
  appId?: string
}

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
const str = (v: unknown) => (typeof v === "string" ? v : "")

// Resolving a session is a remote call on some providers, so a signed-in person's answer is kept briefly.
// Cost of that: signing out on another device is noticed within SESSION_TTL_MS, not instantly. Signing out here evicts it.
const SESSION_TTL_MS = 30_000
const sessions = new Map<string, { user: AppUser; until: number }>()
const sessionKey = (ctx: OpContext) => (ctx.appId && ctx.session ? `${ctx.appId}:${ctx.session}` : "")

async function currentUser(ctx: OpContext): Promise<AppUser | null> {
  if (!ctx.session) return null
  const key = sessionKey(ctx)
  const hit = key ? sessions.get(key) : undefined
  if (hit && hit.until > Date.now()) return hit.user
  const user = await ctx.services.auth.current(ctx.session)
  if (key && user) {
    if (sessions.size > 1000) sessions.clear()
    sessions.set(key, { user, until: Date.now() + SESSION_TTL_MS })
  }
  return user
}

/** "own" means the call must be narrowed to the caller's own records; anything the rule refuses throws. */
function decide(rule: AccessRule, user: AppUser | null): "allow" | "own" {
  if (rule === "public") return "allow"
  if (rule === "none") throw new AppBackendError("You can't do that.", 403)
  if (!user) throw new AppBackendError("Sign in to continue.", 401)
  return rule === "owner" ? "own" : "allow"
}

export async function runAppOp(ctx: OpContext, body: Record<string, unknown> | null): Promise<unknown> {
  const op = str(body?.op)
  const collection = str(body?.collection)
  const id = str(body?.id)
  const declared = (name: string) => !ctx.declaredOnly || !!ctx.model?.collections.some((c) => c.name === name)
  const requireDeclared = (name: string) => {
    if (!declared(name)) throw new AppBackendError("Unknown collection.", 404)
  }
  const accessOf = (name: string) => resolveAccess(ctx.model?.collections.find((c) => c.name === name)?.access)

  const { data, auth } = ctx.services

  const hasViewerDerived = (name: string) => Object.values(ctx.model?.collections.find((c) => c.name === name)?.derived ?? {}).some((d) => "exists" in d)

  /** How a read of `name` is narrowed for this caller (undefined: not at all). Throws when a rule refuses the read. A collection without rules or per-user derived fields never looks the caller up. */
  const readScope = async (name: string): Promise<Scope | undefined> => {
    const access = accessOf(name)
    const viewer = hasViewerDerived(name)
    if (isOpenAccess(access) && !viewer) return undefined
    const user = await currentUser(ctx)
    const outcome = isOpenAccess(access) ? "allow" : decide(access.read, user)
    const scope: Scope = { ...(outcome === "own" ? { ownerId: user!.id } : {}), ...(viewer && user ? { viewerId: user.id } : {}) }
    return Object.keys(scope).length ? scope : undefined
  }

  const listFor = async (name: string): Promise<AppRecord[]> => {
    const scope = await readScope(name)
    return scope ? data.list(name, scope) : data.list(name)
  }

  /** Embeds, under `<field>_`, the record each item's relation field points at, as far as the caller may read the parent collection. */
  const expand = async (items: AppRecord[], col: DataCollection, field: string) => {
    const parent = col.fields.find((f) => f.name === field)?.to
    const ids = [...new Set(items.map((r) => r[field]).filter((v): v is string => typeof v === "string" && v !== ""))]
    let found = new Map<string, AppRecord>()
    if (parent && ids.length) {
      try {
        const scope = await readScope(parent)
        const q: NormalizedQuery = { where: [{ field: "id", op: "in", value: ids }], sort: [{ field: "createdAt", dir: "desc" }], limit: ids.length, expand: [] }
        const res = scope ? await data.query(parent, q, scope) : await data.query(parent, q)
        found = new Map(res.items.map((r) => [String(r.id), r]))
      } catch (e) {
        // A parent the caller may not read is simply not expanded.
        if (!(e instanceof AppBackendError && (e.status === 401 || e.status === 403))) throw e
      }
    }
    for (const r of items) r[`${field}_`] = found.get(String(r[field])) ?? null
  }

  switch (op) {
    case "snapshot": {
      const names = (Array.isArray(body?.collections) ? body.collections : []).map(String).slice(0, 50)
      // One collection the caller may not read must not fail the whole app's load: it is simply empty for them.
      const readable = (n: string) =>
        listFor(n).catch((e) => {
          if (e instanceof AppBackendError && (e.status === 401 || e.status === 403)) return []
          throw e
        })
      const [lists, settings, user, version] = await Promise.all([
        Promise.all(names.map(async (n) => [n, declared(n) ? await readable(n) : []] as const)),
        data.settings(),
        currentUser(ctx),
        data.version(),
      ])
      return { collections: Object.fromEntries(lists), settings, user, version }
    }
    case "version":
      return data.version()
    case "list":
      requireDeclared(collection)
      return listFor(collection)
    case "get": {
      requireDeclared(collection)
      const scope = await readScope(collection)
      const row = scope ? await data.get(collection, id, scope) : await data.get(collection, id)
      // A record that isn't theirs looks the same as one that doesn't exist.
      return scope?.ownerId && row && row.ownerId !== scope.ownerId ? null : row
    }
    case "query": {
      requireDeclared(collection)
      const col = ctx.model?.collections.find((c) => c.name === collection)
      if (!col) throw new AppBackendError("Unknown collection.", 404)
      const scope = await readScope(collection)
      // Only a query that uses "$me" needs to know who is asking beyond what the access rules already looked up.
      const user = JSON.stringify(body?.where ?? {}).includes('"$me"') ? await currentUser(ctx) : null
      const parsed = normalizeQuery(col, body, user?.id)
      if ("error" in parsed) throw new AppBackendError(parsed.error, parsed.status)
      const page = scope ? await data.query(collection, parsed.query, scope) : await data.query(collection, parsed.query)
      for (const field of parsed.query.expand) await expand(page.items, col, field)
      return page
    }
    case "insert": {
      requireDeclared(collection)
      const access = accessOf(collection)
      if (isOpenAccess(access)) return data.insert(collection, obj(body?.values))
      const user = await currentUser(ctx)
      decide(access.create, user)
      return data.insert(collection, obj(body?.values), user?.id)
    }
    case "update": {
      requireDeclared(collection)
      const access = accessOf(collection)
      if (isOpenAccess(access)) return data.update(collection, id, obj(body?.patch))
      const user = await currentUser(ctx)
      return decide(access.update, user) === "own" ? data.update(collection, id, obj(body?.patch), { ownerId: user!.id }) : data.update(collection, id, obj(body?.patch))
    }
    case "remove": {
      requireDeclared(collection)
      const access = accessOf(collection)
      if (isOpenAccess(access)) {
        await data.remove(collection, id)
        return null
      }
      const user = await currentUser(ctx)
      if (decide(access.delete, user) === "own") await data.remove(collection, id, { ownerId: user!.id })
      else await data.remove(collection, id)
      return null
    }
    case "settings":
      return data.settings()
    case "setSetting":
      await data.setSetting(str(body?.key), body?.value)
      return null
    case "upload":
      return ctx.services.upload(str(body?.dataUrl))
    case "auth.current":
      return currentUser(ctx)
    case "auth.signUp":
      return auth.signUp({ name: str(body?.name), email: str(body?.email).trim().toLowerCase(), password: str(body?.password) })
    case "auth.signIn":
      return auth.signIn({ email: str(body?.email).trim().toLowerCase(), password: str(body?.password) })
    case "auth.signOut":
      sessions.delete(sessionKey(ctx))
      await auth.signOut(ctx.session)
      return null
    case "auth.deleteAccount": {
      const user = await currentUser(ctx)
      if (!user) throw new AppBackendError("Sign in to delete your account.", 401)
      // Their records first: if removing the sign-in then fails they are still signed in and can simply try again.
      await data.removeOwnedBy(user.id)
      await auth.deleteAccount(ctx.session)
      sessions.delete(sessionKey(ctx))
      return null
    }
    case "auth.resetPassword":
      await auth.resetPassword(str(body?.email).trim().toLowerCase())
      return null
    default:
      throw new AppBackendError("Unknown operation.", 400)
  }
}

/** A thrown error as the { error, status } a caller should answer with. Unexpected ones are logged here, not leaked. */
export function appOpFailure(e: unknown, what: string): { error: string; status: number } {
  if (e instanceof AppBackendError) return { error: e.message, status: e.status }
  console.error("app backend call failed", what, e)
  const msg = e instanceof Error ? e.message : ""
  // Free hosted databases (CloudHike's, among others) sleep when idle; the first call wakes them.
  if (/ECONNREFUSED|ETIMEDOUT|terminating connection|connect_timeout|sleep/i.test(msg))
    return { error: "The app's database is waking up. Try again in a moment.", status: 503 }
  return { error: "Something went wrong. Please try again.", status: 500 }
}
