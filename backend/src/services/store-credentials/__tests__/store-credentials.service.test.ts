import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  inserted: [] as Record<string, unknown>[],
  stored: null as Record<string, unknown> | null,
  checkAppleKey: vi.fn(),
  checkServiceAccount: vi.fn(),
  parseServiceAccount: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const select = { from: () => select, where: () => select, limit: async () => (m.stored ? [m.stored] : []) }
  return {
    ...actual,
    db: {
      insert: () => ({
        values: (v: Record<string, unknown>) => ({
          returning: async () => {
            m.inserted.push(v)
            return [{ createdAt: new Date(0), lastValidatedAt: null, ...v }]
          },
        }),
      }),
      select: () => select,
    },
  }
})
vi.mock("../apple-key", () => ({
  parseAppleKey: (i: { keyId: string; issuerId: string; p8: string }) => ({ keyId: i.keyId, issuerId: i.issuerId, p8: i.p8 }),
  checkAppleKey: m.checkAppleKey,
}))
vi.mock("../google-key", () => ({ parseServiceAccount: m.parseServiceAccount, checkServiceAccount: m.checkServiceAccount }))

process.env.SECRETS_ENCRYPTION_KEY = "a".repeat(64)
const { getStoreSecret, saveStoreCredential } = await import("../store-credentials.service")
const { StoreCredentialError } = await import("../errors")

const apple = { kind: "apple_asc_key" as const, keyId: "ABC123DEFG", issuerId: "iss", p8: "PEM" }

beforeEach(() => {
  m.inserted.length = 0
  m.stored = null
  m.checkAppleKey.mockReset().mockResolvedValue(undefined)
  m.checkServiceAccount.mockReset().mockResolvedValue(undefined)
  m.parseServiceAccount.mockReset().mockReturnValue({ clientEmail: "sa@x.iam.gserviceaccount.com", privateKey: "k", json: '{"type":"service_account"}' })
})

describe("saveStoreCredential", () => {
  it("stores an Apple key encrypted, showing only its key id", async () => {
    const view = await saveStoreCredential("u1", apple)
    expect(view).toMatchObject({ kind: "apple_asc_key", label: "App Store Connect key", publicId: "ABC123DEFG" })
    expect(view).not.toHaveProperty("secretEnc")
    expect(String(m.inserted[0].secretEnc)).not.toContain("PEM")
  })

  it("saves nothing when Apple or Google refuses the key", async () => {
    m.checkAppleKey.mockRejectedValueOnce(new StoreCredentialError("refused"))
    await expect(saveStoreCredential("u1", apple)).rejects.toThrow("refused")
    m.checkServiceAccount.mockRejectedValueOnce(new StoreCredentialError("refused"))
    await expect(saveStoreCredential("u1", { kind: "google_play_sa", json: "{}" })).rejects.toThrow("refused")
    expect(m.inserted).toHaveLength(0)
  })

  it("refuses an unknown kind", async () => {
    await expect(saveStoreCredential("u1", { kind: "other" } as never)).rejects.toMatchObject({ status: 400 })
  })
})

describe("getStoreSecret", () => {
  it("decrypts a saved key for a submission", async () => {
    await saveStoreCredential("u1", apple)
    m.stored = m.inserted[0]
    await expect(getStoreSecret("u1", String(m.stored.id))).resolves.toEqual({ kind: "apple_asc_key", key: { keyId: "ABC123DEFG", issuerId: "iss", p8: "PEM" } })
  })

  it("answers 404 for a key the user doesn't have", async () => {
    await expect(getStoreSecret("u1", "missing")).rejects.toMatchObject({ status: 404 })
  })
})
