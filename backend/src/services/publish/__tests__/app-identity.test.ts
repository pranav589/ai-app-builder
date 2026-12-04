import { beforeEach, describe, expect, it, vi } from "vitest"

// Every select resolves from this queue in call order (identity row, then uniqueness checks, then users, then builds).
const m = vi.hoisted(() => ({
  selects: [] as unknown[][],
  inserted: [] as Record<string, unknown>[],
  updated: [] as Record<string, unknown>[],
  getConnection: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const chain = { from: () => chain, where: () => chain, limit: async () => m.selects.shift() ?? [] }
  return {
    ...actual,
    db: {
      select: () => chain,
      insert: () => ({
        values: (v: Record<string, unknown>) => ({
          onConflictDoUpdate: () => ({ returning: async () => (m.inserted.push(v), [v]) }),
        }),
      }),
      update: () => ({
        set: (v: Record<string, unknown>) => ({ where: () => ({ returning: async () => (m.updated.push(v), [v]) }) }),
      }),
    },
  }
})
vi.mock("../expo-connect", () => ({ getConnection: m.getConnection }))

const { defaultBundleId, ensureAppIdentity, setBundleId } = await import("../app-identity")

beforeEach(() => {
  m.selects = []
  m.inserted = []
  m.updated = []
  m.getConnection.mockReset().mockResolvedValue({ expoUsername: "pranav-b", status: "active" })
})

const appJson = (id: string, slug = "notes") => JSON.stringify({ expo: { slug, ios: { bundleIdentifier: id }, android: { package: id } } })

describe("defaultBundleId", () => {
  it("builds com.<owner>.<app> from safe parts", () => {
    expect(defaultBundleId("pranav-b", "my-notes")).toBe("com.pranavb.mynotes")
    expect(defaultBundleId("9lives", "3d-app")).toBe("com.lives.dapp")
    expect(defaultBundleId("", "")).toBe("com.tendril.app")
  })
})

describe("ensureAppIdentity", () => {
  it("returns the stored identity untouched", async () => {
    m.selects.push([{ projectId: "p1", iosBundleId: "com.x.y", androidPackage: "com.x.y" }])
    expect((await ensureAppIdentity("p1", "u1")).iosBundleId).toBe("com.x.y")
    expect(m.inserted).toEqual([])
  })

  it("keeps a real ID the app's own app.json names", async () => {
    m.selects.push([])
    const id = await ensureAppIdentity("p1", "u1", appJson("com.acme.notes"))
    expect(id.iosBundleId).toBe("com.acme.notes")
    expect(id.androidPackage).toBe("com.acme.notes")
  })

  it("replaces the old com.anything placeholder with one from the Expo username, made unique", async () => {
    // no identity yet; com.pranavb.notes is taken by another project; com.pranavb.notes2 is free
    m.selects.push([], [{ projectId: "other" }], [])
    const id = await ensureAppIdentity("p1", "u1", appJson("com.anything.notes"))
    expect(id.iosBundleId).toBe("com.pranavb.notes2")
  })

  it("falls back to the email's name when Expo isn't connected", async () => {
    m.getConnection.mockResolvedValueOnce(null)
    m.selects.push([], [{ email: "ada.l@example.com" }], [])
    expect((await ensureAppIdentity("p1", "u1", appJson("com.anything.notes"))).iosBundleId).toBe("com.adal.notes")
  })
})

describe("setBundleId", () => {
  const current = [{ projectId: "p1", iosBundleId: "com.pranavb.notes", androidPackage: "com.pranavb.notes" }]

  it("refuses an invalid ID before touching anything", async () => {
    await expect(setBundleId("p1", "u1", "not valid")).rejects.toMatchObject({ status: 400 })
  })

  it("refuses a change once a build has succeeded", async () => {
    m.selects.push(current, [{ id: "build1" }])
    await expect(setBundleId("p1", "u1", "com.pranavb.journal")).rejects.toMatchObject({ status: 409 })
    expect(m.updated).toEqual([])
  })

  it("refuses an ID another project uses", async () => {
    m.selects.push(current, [], [{ projectId: "other" }])
    await expect(setBundleId("p1", "u1", "com.pranavb.journal")).rejects.toMatchObject({ status: 409 })
  })

  it("sets the same ID for iOS and Android", async () => {
    m.selects.push(current, [], [])
    await setBundleId("p1", "u1", "com.pranavb.journal")
    expect(m.updated[0]).toMatchObject({ iosBundleId: "com.pranavb.journal", androidPackage: "com.pranavb.journal" })
  })
})
