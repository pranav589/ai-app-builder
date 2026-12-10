import { describe, expect, it, vi } from "vitest"
import type { DataModel } from "@app/shared/app-runtime/data-model-types"
import { runAppOp, type OpContext } from "../app-ops"
import { AppBackendError, type AppServices } from "../contract"

type Row = Record<string, unknown>
type Scope = { ownerId?: string }

// An in-memory provider that honours the owner scope the way a real data API must, so these tests
// exercise the rules end to end instead of only asserting on mock calls.
function memoryServices(users: Record<string, { id: string; name: string; email: string }>, seed: Row[] = []) {
  let rows = [...seed]
  let n = 0
  const gone = () => new AppBackendError("That item no longer exists.", 404)
  const mine = (r: Row, scope?: Scope) => !scope?.ownerId || r.ownerId === scope.ownerId
  const data = {
    list: vi.fn(async (_c: string, scope?: Scope) => rows.filter((r) => mine(r, scope))),
    get: vi.fn(async (_c: string, id: string) => rows.find((r) => r.id === id) ?? null),
    insert: vi.fn(async (_c: string, values: Row, ownerId?: string) => {
      const { ownerId: _ignored, ...rest } = values
      const rec = { ...rest, id: `r${++n}`, ownerId: ownerId ?? null }
      rows = [rec, ...rows]
      return rec
    }),
    update: vi.fn(async (_c: string, id: string, patch: Row, scope?: Scope) => {
      const i = rows.findIndex((r) => r.id === id && mine(r, scope))
      if (i < 0) throw gone()
      rows[i] = { ...rows[i], ...patch }
      return rows[i]
    }),
    remove: vi.fn(async (_c: string, id: string, scope?: Scope) => {
      const before = rows.length
      rows = rows.filter((r) => !(r.id === id && mine(r, scope)))
      if (scope?.ownerId && rows.length === before) throw gone()
    }),
    settings: vi.fn(async () => ({})),
    setSetting: vi.fn(),
    removeOwnedBy: vi.fn(),
    version: vi.fn(async () => 1),
  }
  const auth = { current: vi.fn(async (token: string) => users[token] ?? null), signUp: vi.fn(), signIn: vi.fn(), signOut: vi.fn(async () => {}), resetPassword: vi.fn(), deleteAccount: vi.fn() }
  return { services: { data, auth, upload: vi.fn() } as unknown as AppServices, data, auth }
}

const users = { ta: { id: "ua", name: "Ann", email: "a@x.y" }, tb: { id: "ub", name: "Bo", email: "b@x.y" } }
const modelWith = (access: unknown): DataModel =>
  ({ collections: [{ name: "posts", label: "Posts", fields: [], seed: [], access }], settings: {}, user: { name: "A", email: "a@b.c" }, hash: "h" }) as DataModel
const rctx = (services: AppServices, access: unknown, session = "", over: Partial<OpContext> = {}): OpContext => ({
  services,
  model: modelWith(access),
  session,
  declaredOnly: true,
  ...over,
})
const list = { op: "list", collection: "posts" }

describe("runAppOp access rules", () => {
  it("leaves a collection without rules exactly as it was: no session lookup, nothing stamped", async () => {
    const m = memoryServices(users)
    await runAppOp(rctx(m.services, undefined, "ta"), { op: "insert", collection: "posts", values: { text: "hi" } })
    expect(m.auth.current).not.toHaveBeenCalled()
    expect(m.data.insert).toHaveBeenCalledWith("posts", { text: "hi" })
    await runAppOp(rctx(m.services, "open"), list)
    expect(m.data.list).toHaveBeenLastCalledWith("posts")
  })

  describe("shared (public read, signed-in create, owner edit)", () => {
    it("lets anyone read, but asks an anonymous caller to sign in to create", async () => {
      const m = memoryServices(users, [{ id: "s1", text: "seed", ownerId: null }])
      expect(await runAppOp(rctx(m.services, "shared"), list)).toHaveLength(1)
      await expect(runAppOp(rctx(m.services, "shared"), { op: "insert", collection: "posts", values: { text: "x" } })).rejects.toMatchObject({ status: 401 })
      expect(m.data.insert).not.toHaveBeenCalled()
    })

    it("stamps the signed-in user as owner", async () => {
      const m = memoryServices(users)
      const rec = (await runAppOp(rctx(m.services, "shared", "ta"), { op: "insert", collection: "posts", values: { text: "x", ownerId: "ub" } })) as { ownerId: string }
      expect(rec.ownerId).toBe("ua")
      // The caller's id is the third argument; whatever ownerId the app sent in `values` is the data API's to discard.
      expect(m.data.insert).toHaveBeenCalledWith("posts", { text: "x", ownerId: "ub" }, "ua")
    })

    it("lets only the owner change or delete a record; anyone else gets 'no longer exists'", async () => {
      const m = memoryServices(users)
      const rec = (await runAppOp(rctx(m.services, "shared", "ta"), { op: "insert", collection: "posts", values: { text: "mine" } })) as { id: string }
      await expect(runAppOp(rctx(m.services, "shared", "tb"), { op: "update", collection: "posts", id: rec.id, patch: { text: "hijack" } })).rejects.toMatchObject({ status: 404 })
      await expect(runAppOp(rctx(m.services, "shared", "tb"), { op: "remove", collection: "posts", id: rec.id })).rejects.toMatchObject({ status: 404 })
      await expect(runAppOp(rctx(m.services, "shared"), { op: "update", collection: "posts", id: rec.id, patch: {} })).rejects.toMatchObject({ status: 401 })
      expect(await runAppOp(rctx(m.services, "shared", "ta"), { op: "update", collection: "posts", id: rec.id, patch: { text: "edited" } })).toMatchObject({ text: "edited" })
      await runAppOp(rctx(m.services, "shared", "ta"), { op: "remove", collection: "posts", id: rec.id })
      expect(await runAppOp(rctx(m.services, "shared"), list)).toEqual([])
    })

    it("treats a seed row (no owner) as read-only for everyone", async () => {
      const m = memoryServices(users, [{ id: "s1", text: "seed", ownerId: null }])
      await expect(runAppOp(rctx(m.services, "shared", "ta"), { op: "update", collection: "posts", id: "s1", patch: { text: "x" } })).rejects.toMatchObject({ status: 404 })
      await expect(runAppOp(rctx(m.services, "shared", "ta"), { op: "remove", collection: "posts", id: "s1" })).rejects.toMatchObject({ status: 404 })
    })
  })

  describe("private (only the owner reads or changes)", () => {
    const seed = [
      { id: "a1", text: "ann", ownerId: "ua" },
      { id: "b1", text: "bo", ownerId: "ub" },
    ]

    it("asks to sign in, then lists only the caller's own records", async () => {
      const m = memoryServices(users, seed)
      await expect(runAppOp(rctx(m.services, "private"), list)).rejects.toMatchObject({ status: 401 })
      expect(await runAppOp(rctx(m.services, "private", "ta"), list)).toEqual([seed[0]])
      expect(m.data.list).toHaveBeenLastCalledWith("posts", { ownerId: "ua" })
    })

    it("answers null for someone else's record, the same as a missing one", async () => {
      const m = memoryServices(users, seed)
      expect(await runAppOp(rctx(m.services, "private", "ta"), { op: "get", collection: "posts", id: "b1" })).toBeNull()
      expect(await runAppOp(rctx(m.services, "private", "ta"), { op: "get", collection: "posts", id: "a1" })).toEqual(seed[0])
    })

    it("empties the collection in a snapshot for a caller who may not read it, instead of failing the whole load", async () => {
      const m = memoryServices(users, seed)
      const anon = (await runAppOp(rctx(m.services, "private"), { op: "snapshot", collections: ["posts"] })) as { collections: Record<string, unknown[]> }
      expect(anon.collections.posts).toEqual([])
      const ann = (await runAppOp(rctx(m.services, "private", "ta"), { op: "snapshot", collections: ["posts"] })) as { collections: Record<string, unknown[]> }
      expect(ann.collections.posts).toEqual([seed[0]])
    })
  })

  it("refuses with 403 whatever a rule of 'none' covers, even to a signed-in user", async () => {
    const m = memoryServices(users)
    const lockedDown = { read: "public", create: "none", update: "none", delete: "none" }
    await expect(runAppOp(rctx(m.services, lockedDown, "ta"), { op: "insert", collection: "posts", values: {} })).rejects.toMatchObject({ status: 403 })
    await expect(runAppOp(rctx(m.services, lockedDown, "ta"), { op: "remove", collection: "posts", id: "x" })).rejects.toMatchObject({ status: 403 })
    expect(await runAppOp(rctx(m.services, lockedDown), list)).toEqual([])
  })

  it("applies the same rules in the builder's own preview, so it behaves like the published app", async () => {
    const m = memoryServices(users)
    await expect(runAppOp(rctx(m.services, "shared", "", { declaredOnly: false }), { op: "insert", collection: "posts", values: {} })).rejects.toMatchObject({ status: 401 })
  })

  describe("session cache", () => {
    it("looks a session up once per app within the window, and again for another app", async () => {
      const m = memoryServices(users)
      await runAppOp(rctx(m.services, "private", "ta", { appId: "app-1" }), list)
      await runAppOp(rctx(m.services, "private", "ta", { appId: "app-1" }), list)
      expect(m.auth.current).toHaveBeenCalledTimes(1)
      await runAppOp(rctx(m.services, "private", "ta", { appId: "app-2" }), list)
      expect(m.auth.current).toHaveBeenCalledTimes(2)
    })

    it("forgets a session when it signs out here", async () => {
      const m = memoryServices(users)
      const c = () => rctx(m.services, "private", "ta", { appId: "app-3" })
      await runAppOp(c(), list)
      await runAppOp(c(), { op: "auth.signOut" })
      await runAppOp(c(), list)
      expect(m.auth.current).toHaveBeenCalledTimes(2)
    })

    it("never caches a missing user, so signing in takes effect immediately", async () => {
      const m = memoryServices({})
      const c = () => rctx(m.services, "private", "late", { appId: "app-4" })
      await expect(runAppOp(c(), list)).rejects.toMatchObject({ status: 401 })
      m.auth.current.mockResolvedValueOnce({ id: "uz", name: "Z", email: "z@x.y" })
      expect(await runAppOp(c(), list)).toEqual([])
    })
  })
})
