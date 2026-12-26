import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { holdsDate } from "@app/shared/app-runtime/field-values"
import { encodeCursor, type Clause, type NormalizedQuery, type Scalar, type SortKey } from "@app/shared/app-runtime/query"
import { AppBackendError, type AppRecord, type AppServices, type AppUser, type QueryPage, type Scope, inGroup, narrows } from "./contract"

// A provider that keeps everything in a plain object. The render gate (verify/gates/render.ts) runs a
// screen's REST calls through the real op dispatcher on top of it, so a screen that filters, pages,
// expands a relation or reads a count behaves there as it will against a real database. It follows the
// same rules as the Postgres data API (postgres-data/data.ts): foreign keys with their delete rules,
// unique sets, derived values, nulls-last ordering with an id tiebreak, keyset cursors. Nothing here is
// persisted or shipped in an export.

export type MemoryState = {
  collections: Record<string, AppRecord[]>
  settings: Record<string, unknown>
  user: { name: string; email: string } | null
}

const newId = () => `r${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
const gone = () => new AppBackendError("That item no longer exists.", 404)

export function memoryServices(state: MemoryState, model: DataModel | null | undefined): AppServices {
  const collectionOf = (name: string) => model?.collections.find((c) => c.name === name)
  const rowsOf = (name: string) => (state.collections[name] ??= [])
  const isDate = (collection: string, field: string) => {
    const type = collectionOf(collection)?.fields.find((f) => f.name === field)?.type
    return field === "createdAt" || field === "updatedAt" || (!!type && holdsDate(type))
  }
  let version = 0

  // ---- reading

  const withDerived = (collection: string, row: AppRecord, viewerId?: string): AppRecord => {
    const out: AppRecord = { ownerId: null, ...row }
    for (const [name, d] of Object.entries(collectionOf(collection)?.derived ?? {})) {
      const [child, field] = ("count" in d ? d.count : d.exists).split(".")
      const kids = rowsOf(child).filter((r) => r[field] === row.id)
      out[name] = "count" in d ? kids.length : !!viewerId && kids.some((r) => r.ownerId === viewerId)
    }
    return out
  }
  const inScope = (r: AppRecord, scope?: Scope) =>
    (!scope?.ownerId || r.ownerId === scope.ownerId) && (!scope?.within || inGroup(r, scope.within))
  const visible = (collection: string, scope?: Scope) => rowsOf(collection).filter((r) => inScope(r, scope))

  const same = (collection: string, field: string, a: Scalar, b: Scalar) => (isDate(collection, field) ? Date.parse(String(a)) === Date.parse(String(b)) : a === b)
  const compare = (collection: string, field: string, a: Scalar, b: Scalar) => {
    if (isDate(collection, field)) return Date.parse(String(a)) - Date.parse(String(b))
    if (typeof a === "number" && typeof b === "number") return a - b
    return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0
  }

  const matches = (collection: string, row: AppRecord, c: Clause): boolean => {
    const v = (row[c.field] ?? null) as Scalar
    switch (c.op) {
      case "isNull":
        return (v === null) === c.value
      case "eq":
        return v !== null && same(collection, c.field, v, c.value as Scalar)
      case "ne":
        // "is distinct from": a row with no value is not equal to anything, so it matches.
        return v === null || !same(collection, c.field, v, c.value as Scalar)
      case "in":
        return v !== null && (c.value as Scalar[]).some((x) => same(collection, c.field, v, x))
      case "contains":
        return typeof v === "string" && v.toLowerCase().includes(String(c.value).toLowerCase())
      default: {
        if (v === null) return false
        const d = compare(collection, c.field, v, c.value as Scalar)
        return c.op === "gt" ? d > 0 : c.op === "gte" ? d >= 0 : c.op === "lt" ? d < 0 : d <= 0
      }
    }
  }

  /** Orders by the sort keys (empty values last whichever way), then by id. */
  const ordering = (collection: string, sort: SortKey[]) => (a: AppRecord, b: AppRecord) => {
    for (const s of sort) {
      const x = (a[s.field] ?? null) as Scalar
      const y = (b[s.field] ?? null) as Scalar
      if (x === null && y === null) continue
      if (x === null) return 1
      if (y === null) return -1
      const d = compare(collection, s.field, x, y)
      if (d !== 0) return s.dir === "asc" ? d : -d
    }
    return String(a.id) < String(b.id) ? -1 : String(a.id) > String(b.id) ? 1 : 0
  }

  // ---- writing

  const checkRelations = (collection: string, values: AppRecord) => {
    for (const f of collectionOf(collection)?.fields ?? []) {
      if (f.type !== "relation" || !f.to) continue
      if (values[f.name] === "") values[f.name] = null
      const v = values[f.name]
      if (v !== undefined && v !== null && !rowsOf(f.to).some((r) => r.id === v)) throw new AppBackendError("That refers to an item that doesn't exist.", 400)
    }
  }

  const checkUnique = (collection: string, candidate: AppRecord, selfId?: string) => {
    for (const set of collectionOf(collection)?.unique ?? []) {
      const values = set.map((n) => candidate[n])
      // Like a database unique index, a row with an empty value in the set is never a duplicate.
      if (values.some((v) => v === undefined || v === null)) continue
      if (rowsOf(collection).some((r) => r.id !== selfId && set.every((n, i) => r[n] === values[i]))) throw new AppBackendError("That already exists.", 409)
    }
  }

  /** What deleting a record removes or clears, or a 409 when a "restrict" relation still points at it. Nothing changes until the whole plan is known. */
  const planDelete = (collection: string, id: string, plan = { deletes: [] as [string, string][], clears: [] as [string, string, string][] }) => {
    for (const dep of model?.collections ?? []) {
      for (const f of dep.fields) {
        if (f.type !== "relation" || f.to !== collection) continue
        for (const r of rowsOf(dep.name).filter((x) => x[f.name] === id)) {
          if (f.onDelete === "restrict") throw new AppBackendError("That can't be deleted because other items still use it.", 409)
          if (f.onDelete === "cascade") {
            // A self-relation can loop back (a record that is its own parent, or two that point at each other).
            if (plan.deletes.some(([c, x]) => c === dep.name && x === String(r.id))) continue
            plan.deletes.push([dep.name, String(r.id)])
            planDelete(dep.name, String(r.id), plan)
          } else plan.clears.push([dep.name, String(r.id), f.name])
        }
      }
    }
    return plan
  }

  const user: AppUser | null = state.user ? { id: "preview-user", ...state.user } : null
  const session = async () => ({ token: "render-gate", user: user ?? { id: "preview-user", name: "Sample User", email: "sample@example.com" } })

  return {
    data: {
      async list(collection, scope) {
        return visible(collection, scope).map((r) => withDerived(collection, r, scope?.viewerId))
      },
      async get(collection, id, scope) {
        const r = visible(collection, scope).find((x) => x.id === id)
        return r ? withDerived(collection, r, scope?.viewerId) : null
      },
      async query(collection, q: NormalizedQuery, scope): Promise<QueryPage> {
        const order = ordering(collection, q.sort)
        const after = q.after ? { id: q.after.id, ...Object.fromEntries(q.sort.map((s, i) => [s.field, q.after!.values[i]])) } : null
        const rows = visible(collection, scope)
          .filter((r) => q.where.every((c) => matches(collection, r, c)))
          .sort(order)
          .filter((r) => !after || order(r, after) > 0)
          .slice(0, q.limit + 1)
          .map((r) => withDerived(collection, r, scope?.viewerId))
        const items = rows.slice(0, q.limit)
        return { items, ...(rows.length > q.limit ? { nextCursor: encodeCursor(q.sort, items[items.length - 1]) } : {}) }
      },
      async insert(collection, values, ownerId) {
        const { id: _i, createdAt: _c, updatedAt: _u, ownerId: _o, ...rest } = values
        checkRelations(collection, rest)
        const row: AppRecord = { ...rest, id: newId(), ownerId: ownerId ?? null, createdAt: new Date().toISOString() }
        checkUnique(collection, row)
        state.collections[collection] = [row, ...rowsOf(collection)]
        version++
        return { ...row }
      },
      async update(collection, id, patch, scope) {
        const rows = rowsOf(collection)
        const i = rows.findIndex((r) => r.id === id && inScope(r, scope))
        if (i < 0) throw gone()
        const { id: _i, createdAt: _c, updatedAt: _u, ownerId: _o, ...rest } = patch
        checkRelations(collection, rest)
        const next: AppRecord = { ...rows[i], ...rest, updatedAt: new Date().toISOString() }
        checkUnique(collection, next, id)
        rows[i] = next
        version++
        return { ...next }
      },
      async remove(collection, id, scope) {
        const target = rowsOf(collection).find((r) => r.id === id && inScope(r, scope))
        if (!target) {
          if (narrows(scope)) throw gone()
          return
        }
        const plan = planDelete(collection, id)
        const dead = new Set([[collection, id], ...plan.deletes].map(([c, i]) => `${c}/${i}`))
        for (const name of new Set([collection, ...plan.deletes.map(([c]) => c)])) state.collections[name] = rowsOf(name).filter((r) => !dead.has(`${name}/${r.id}`))
        for (const [c, rid, field] of plan.clears) {
          const row = rowsOf(c).find((r) => r.id === rid)
          if (row) row[field] = null
        }
        version++
      },
      async removeOwnedBy(ownerId) {
        // One record at a time, so the foreign keys' delete rules apply as they do in a real database.
        for (const name of Object.keys(state.collections)) {
          for (const row of rowsOf(name).filter((r) => r.ownerId === ownerId)) await this.remove(name, String(row.id))
        }
      },
      async settings() {
        return state.settings
      },
      async setSetting(key, value) {
        state.settings[key] = value
        version++
      },
      async version() {
        return version
      },
    },
    auth: {
      current: async () => user,
      signUp: session,
      signIn: session,
      signOut: async () => {},
      resetPassword: async () => {},
      deleteAccount: async () => {},
    },
    upload: async (dataUrl) => ({ url: dataUrl }),
  }
}
