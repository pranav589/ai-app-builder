import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  upserts: [] as Record<string, unknown>[],
  putObject: vi.fn(async () => undefined),
  getObjectBuffer: vi.fn(),
  setBundleId: vi.fn(),
}))

vi.mock("@/db", async (orig) => {
  const actual = await orig<typeof import("@/db")>()
  const chain = { from: () => chain, where: () => chain, limit: async () => (m.row ? [m.row] : []) }
  return {
    ...actual,
    db: {
      select: () => chain,
      insert: () => ({ values: (v: Record<string, unknown>) => ({ onConflictDoUpdate: async () => void m.upserts.push(v) }) }),
    },
  }
})
vi.mock("../../storage", () => ({ putObject: m.putObject, getObjectBuffer: m.getObjectBuffer, signedDownloadUrl: async () => "https://signed" }))
vi.mock("../../publish/app-identity", () => ({ setBundleId: m.setBundleId, ensureAppIdentity: vi.fn(), isIdentityLocked: vi.fn() }))

const { saveStoreImage, storeExportFiles, updateStoreSettings } = await import("../store-settings.service")

function png(width: number, height: number, colorType = 2) {
  const b = Buffer.alloc(40)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]).copy(b)
  b.writeUInt32BE(width, 16)
  b.writeUInt32BE(height, 20)
  b[24] = 8
  b[25] = colorType
  return b
}

beforeEach(() => {
  m.row = null
  m.upserts = []
  m.putObject.mockClear()
  m.getObjectBuffer.mockReset()
  m.setBundleId.mockReset()
})

describe("saveStoreImage", () => {
  it("stores a 1024×1024 PNG icon under the project's key", async () => {
    expect(await saveStoreImage("p1", "icon", png(1024, 1024))).toEqual({ warning: null })
    expect(m.putObject).toHaveBeenCalledWith("store/p1/icon.png", expect.any(Buffer), "image/png")
    expect(m.upserts[0]).toMatchObject({ projectId: "p1", iconKey: "store/p1/icon.png" })
  })

  it("refuses an icon of the wrong size, and anything that isn't a PNG", async () => {
    await expect(saveStoreImage("p1", "icon", png(512, 512))).rejects.toMatchObject({ status: 400 })
    await expect(saveStoreImage("p1", "icon", Buffer.from("GIF89a, not a png at all......"))).rejects.toMatchObject({ status: 400 })
    expect(m.putObject).not.toHaveBeenCalled()
  })

  it("warns about an icon with an alpha channel but still saves it", async () => {
    const { warning } = await saveStoreImage("p1", "icon", png(1024, 1024, 6))
    expect(warning).toMatch(/transparency/)
    expect(m.putObject).toHaveBeenCalled()
  })

  it("takes a splash image of any size", async () => {
    await saveStoreImage("p1", "splash", png(1284, 2778))
    expect(m.upserts[0]).toMatchObject({ splashKey: "store/p1/splash.png" })
  })
})

describe("updateStoreSettings validation", () => {
  it("refuses a non-https privacy URL, a bad colour, a long name and an unknown permission", async () => {
    await expect(updateStoreSettings("p1", "u1", { privacyUrl: "http://x.dev/privacy" })).rejects.toMatchObject({ status: 400 })
    await expect(updateStoreSettings("p1", "u1", { splashBackground: "blue" })).rejects.toMatchObject({ status: 400 })
    await expect(updateStoreSettings("p1", "u1", { displayName: "x".repeat(31) })).rejects.toMatchObject({ status: 400 })
    await expect(updateStoreSettings("p1", "u1", { permissionText: { microphone: "hi" } })).rejects.toMatchObject({ status: 400 })
    expect(m.upserts).toEqual([])
  })
})

describe("storeExportFiles", () => {
  const appJson = JSON.stringify({ expo: { name: "Notes", plugins: [] } })

  it("passes app.json through when the project has no store settings", async () => {
    expect(await storeExportFiles("p1", appJson)).toEqual({ appJson, binaries: {} })
  })

  it("ships the icon and points app.json at it", async () => {
    m.row = { iconKey: "store/p1/icon.png", splashKey: null, displayName: null, splashBackground: null, permissionText: {} }
    m.getObjectBuffer.mockResolvedValueOnce(Buffer.from("icon-bytes"))
    const out = await storeExportFiles("p1", appJson)
    expect(out.binaries["assets/store/icon.png"]).toEqual(Buffer.from("icon-bytes"))
    expect(JSON.parse(out.appJson).expo.icon).toBe("./assets/store/icon.png")
  })

  it("ships the Firebase file and points Android at it", async () => {
    m.row = { iconKey: null, splashKey: null, displayName: null, splashBackground: null, permissionText: {}, googleServices: '{"project_info":{}}' }
    const out = await storeExportFiles("p1", appJson)
    expect(out.binaries["google-services.json"]?.toString()).toBe('{"project_info":{}}')
    expect(JSON.parse(out.appJson).expo.android.googleServicesFile).toBe("./google-services.json")
  })

  it("leaves out an image storage can't return, and doesn't point app.json at it", async () => {
    m.row = { iconKey: "store/p1/icon.png", splashKey: null, displayName: null, splashBackground: null, permissionText: {} }
    m.getObjectBuffer.mockRejectedValueOnce(new Error("NoSuchKey"))
    vi.spyOn(console, "error").mockImplementationOnce(() => {})
    const out = await storeExportFiles("p1", appJson)
    expect(out.binaries).toEqual({})
    expect(JSON.parse(out.appJson).expo.icon).toBeUndefined()
  })
})
