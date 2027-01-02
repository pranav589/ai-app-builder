import { AppBackendError, inGroup, narrows, type AppRecord, type AppServices, type AppUser, type Scope } from "./contract"
import { groupField, isMemberRule, isOpenAccess, isRoleRule, memberLink, partyLink, resolveAccess } from "@app/shared/app-runtime/access"
import type { AccessRule, CollectionAccess, DataCollection, DataModel } from "@app/shared/app-runtime/data-model-types"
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

/** Whether a record falls outside a scope a single-record read can't narrow in the query itself. */
const outside = (row: AppRecord, scope: Scope) =>
  (!!scope.ownerId && row.ownerId !== scope.ownerId) || (!!scope.within && !inGroup(row, scope.within))

export async function runAppOp(ctx: OpContext, body: Record<string, unknown> | null): Promise<unknown> {
  const op = str(body?.op)
  const collection = str(body?.collection)
  const id = str(body?.id)
  const declared = (name: string) => !ctx.declaredOnly || !!ctx.model?.collections.some((c) => c.name === name)
  const requireDeclared = (name: string) => {
    if (!declared(name)) throw new AppBackendError("Unknown collection.", 404)
  }
  const collectionOf = (name: string) => ctx.model?.collections.find((c) => c.name === name)
  const accessOf = (name: string) => resolveAccess(collectionOf(name)?.access)

  const { data, auth } = ctx.services

  const hasViewerDerived = (name: string) => Object.values(collectionOf(name)?.derived ?? {}).some((d) => "exists" in d)

  /** The records of `name` the caller may `action` under `rule`: owner-only narrows to theirs, members-only to the groups they joined, party to theirs and those about records they created. Throws when the rule refuses them. */
  const scopeFor = async (name: string, action: keyof CollectionAccess, rule: AccessRule, user: AppUser | null): Promise<Scope> => {
    if (rule === "public") return {}
    if (rule === "none") throw new AppBackendError("You can't do that.", 403)
    if (!user) throw new AppBackendError("Sign in to continue.", 401)
    if (rule === "signedIn") return {}
    if (rule === "owner") return { ownerId: user.id }
    // No roles are kept here, so nobody has one: what is left is the creator's own.
    if (isRoleRule(rule)) {
      if (action === "create" || !rule.owner) throw new AppBackendError("You can't do that.", 403)
      return { ownerId: user.id }
    }
    if (!isMemberRule(rule)) {
      const party = partyLink(rule, action, name, ctx.model?.collections ?? [])
      if ("problem" in party) return { ownerId: user.id }
      const mine = await data.list(party.parent, { ownerId: user.id })
      return { within: { field: party.field, ids: mine.map((r) => String(r.id)), creator: user.id } }
    }
    const link = memberLink(rule, action, name, ctx.model?.collections ?? [])
    // The same fallback the data model gets for a rule that doesn't resolve.
    if ("problem" in link) return { ownerId: user.id }
    const joined = await data.list(link.memberships, { ownerId: user.id })
    const ids = joined.map((m) => m[link.group]).filter((g): g is string => typeof g === "string" && g !== "")
    // Whoever created a record keeps it, so a group's creator sees it (and can add the membership) before joining.
    return { within: { field: link.field, ids, ...(action === "create" ? {} : { creator: user.id }) } }
  }

  /** How a read of `name` is narrowed for this caller (undefined: not at all). Throws when a rule refuses the read. A collection without rules or per-user derived fields never looks the caller up. */
  const readScope = async (name: string): Promise<Scope | undefined> => {
    const access = accessOf(name)
    const viewer = hasViewerDerived(name)
    if (isOpenAccess(access) && !viewer) return undefined
    const user = await currentUser(ctx)
    const scope: Scope = { ...(isOpenAccess(access) ? {} : await scopeFor(name, "read", access.read, user)), ...(viewer && user ? { viewerId: user.id } : {}) }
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
      return scope && row && outside(row, scope) ? null : row
    }
    case "query": {
      requireDeclared(collection)
      const col = collectionOf(collection)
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
      const values = obj(body?.values)
      const scope = await scopeFor(collection, "create", access.create, user)
      if (scope.within && !scope.within.ids.includes(String(values[scope.within.field]))) throw new AppBackendError("Only members of that group can do that.", 403)
      return data.insert(collection, values, user?.id)
    }
    case "update": {
      requireDeclared(collection)
      const access = accessOf(collection)
      const patch = obj(body?.patch)
      if (isOpenAccess(access)) return data.update(collection, id, patch)
      const scope = await scopeFor(collection, "update", access.update, await currentUser(ctx))
      const col = collectionOf(collection)
      const fixed = col && groupField(col, ctx.model?.collections ?? [])
      if (fixed && fixed in patch) throw new AppBackendError("A record can't be moved to another group.", 403)
      return narrows(scope) ? data.update(collection, id, patch, scope) : data.update(collection, id, patch)
    }
    case "remove": {
      requireDeclared(collection)
      const access = accessOf(collection)
      if (isOpenAccess(access)) {
        await data.remove(collection, id)
        return null
      }
      const scope = await scopeFor(collection, "delete", access.delete, await currentUser(ctx))
      if (narrows(scope)) await data.remove(collection, id, scope)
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
  // Free hosted databases sleep when idle; the first call wakes them.
  if (/ECONNREFUSED|ETIMEDOUT|terminating connection|connect_timeout|sleep/i.test(msg))
    return { error: "The app's database is waking up. Try again in a moment.", status: 503 }
  return { error: "Something went wrong. Please try again.", status: 500 }
}
